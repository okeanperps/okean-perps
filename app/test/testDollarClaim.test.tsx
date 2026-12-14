import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOW_TEST_BALANCE, TestDollarClaim } from "@/components/TestDollarClaim";
import { setMarginToken } from "@/lib/marginToken";
import { NETWORKS, type NetworkKey } from "@/lib/network";
import type { TestDollarState } from "@/lib/testTokens";
import { randomAddress, USDC } from "./fixtures";

const state = vi.hoisted(() => ({
  connection: { status: "connected", address: "0x" } as { status: string; address?: string },
  dollar: undefined as TestDollarState | undefined,
}));
const writes = vi.hoisted(() => ({
  claimTestDollar: vi.fn(async (..._args: unknown[]) => {
    throw new Error("stopped in test");
  }),
}));

vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
vi.mock("@/hooks/useTestTokens", () => ({
  useTestDollar: () => ({ data: state.dollar }),
}));
vi.mock("@/lib/tx", () => writes);

const token = randomAddress();
const wallet = randomAddress();
const now = () => BigInt(Math.floor(Date.now() / 1000));

function dollar(overrides: Partial<TestDollarState> = {}): TestDollarState {
  return { amount: 25_000n * USDC, nextClaimAt: 0n, balance: 0n, gas: 10n ** 16n, ...overrides };
}

function show(network: NetworkKey, needed?: bigint) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TestDollarClaim network={network} token={token} needed={needed} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  state.connection = { status: "connected", address: wallet };
  state.dollar = dollar();
  writes.claimTestDollar.mockClear();
  act(() => {
    setMarginToken("robinhood-demo", { address: token, symbol: "tUSDG", decimals: 6 });
    setMarginToken("elysium-demo", { address: token, symbol: "tUSDC", decimals: 6 });
    setMarginToken("robinhood", { address: token, symbol: "USDG", decimals: 6 });
  });
});

describe("free test tokens", () => {
  it("offers a wallet low on a demo network's test dollar a claim from its faucet", () => {
    state.dollar = dollar({ balance: 12n * USDC });
    show("robinhood-demo");
    expect(screen.getByText(/Your wallet holds 12.00 tUSDG\./)).toBeTruthy();
    expect(screen.getByText(/each claim gives 25,000.00/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Get free test tokens" }));
    // The claim goes to the network the panel is for, with that network's own token.
    expect(writes.claimTestDollar).toHaveBeenCalledWith("robinhood-demo", token);
  });

  it("stays out of the way while the wallet has enough for what it is doing", () => {
    state.dollar = dollar({ balance: LOW_TEST_BALANCE });
    show("elysium-demo");
    expect(screen.queryByRole("button", { name: "Get free test tokens" })).toBeNull();
    cleanup();
    // Enough in general, not for this order.
    show("elysium-demo", 500n * USDC);
    expect(screen.getByText(/Your wallet holds 100.00 tUSDC, less than this needs\./)).toBeTruthy();
  });

  it("is never shown on a main network", () => {
    show("robinhood");
    show("elysium");
    expect(screen.queryByRole("button", { name: "Get free test tokens" })).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it("says when the next claim opens, and waits for it", () => {
    const at = now() + 3_600n;
    state.dollar = dollar({ nextClaimAt: at });
    show("elysium-demo");
    expect(screen.getByText(/Your next claim opens at .* UTC, in /)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Get free test tokens" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ["robinhood-demo", "ETH", "Robinhood Chain"],
    ["elysium-demo", "HYPE", "Elysium"],
  ] as const)("tells a %s wallet with no gas where to get it", (network, coin, family) => {
    state.dollar = dollar({ gas: 0n });
    show(network);
    expect(
      screen.getByText(
        new RegExp(`Your wallet has no ${coin} on ${family} testnet to pay the gas a claim costs`),
      ),
    ).toBeTruthy();
    const faucet = NETWORKS[network].GAS_FAUCET!;
    // The faucet the docs list for the network.
    expect(screen.getByRole("link", { name: faucet.name }).getAttribute("href")).toBe(faucet.url);
    const button = screen.getByRole("button", { name: "Get free test tokens" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows nothing without a wallet", () => {
    state.connection = { status: "disconnected" };
    show("robinhood-demo");
    expect(document.body.textContent).toBe("");
  });
});
