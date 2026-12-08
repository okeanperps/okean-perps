import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  type Address,
  type Hex,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { marginTokenRead, randomAddress, USDC } from "./fixtures";

const ROOT: Hex = `0x${"33".repeat(32)}`;
const lib = vi.hoisted(() => ({ treeForAccount: vi.fn(), signAndSend: vi.fn() }));
const wallet = vi.hoisted(() => ({
  waitForTransactionReceipt: vi.fn(async (): Promise<unknown> => ({ status: "success", logs: [] })),
}));

vi.mock("@/hooks/useQuantum", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useQuantum")>()),
  useQuantumAccountState: () => ({
    data: { dailyCap: 1_000n * USDC, spentToday: 400n * USDC, root: ROOT, nextLeaf: 2 },
  }),
}));
vi.mock("@/lib/walletLoader", () => ({ loadWallet: async () => ({ config: {}, core: wallet }) }));
vi.mock("@/lib/client", () => ({ clientFor: () => ({}) }));
vi.mock("@/lib/quantumAccount", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quantumAccount")>()),
  treeForAccount: lib.treeForAccount,
  signAndSend: lib.signAndSend,
}));

import { AllowMarket, TradeFrom } from "@/components/TradeFrom";
import { quantumAccountAbi } from "@/lib/quantumAbi";
import { setQuantumStores, setTradingThrough, tradingThrough } from "@/lib/quantumAccount";
import { memoryPendingStore, pendingKey } from "@/lib/oqa1/account";
import { memoryTreeCache } from "@/lib/oqa1/treeCache";

function show(node: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: (_n: string, _o: unknown, work: () => unknown) => work() },
  });
  setQuantumStores({ pending: memoryPendingStore(), trees: memoryTreeCache() });
  lib.treeForAccount.mockReset().mockResolvedValue({ root: ROOT });
  lib.signAndSend.mockReset().mockResolvedValue("0xhash");
});
afterEach(() => act(() => setTradingThrough(null)));

describe("trading from a quantum account", () => {
  it("is not offered without one", () => {
    show(<TradeFrom quantum={null} />);
    expect(screen.queryByRole("group", { name: "Trade from" })).toBeNull();
  });

  it("routes the page's orders through the account once chosen, and back to the wallet", () => {
    marginTokenRead("tUSDC");
    const quantum = randomAddress();
    show(<TradeFrom quantum={quantum} />);
    expect(tradingThrough()).toBeNull();
    fireEvent.click(screen.getByLabelText("Quantum account"));
    expect(tradingThrough()).toBe(quantum);
    expect(screen.getByText(/Left to deposit today: 600.00 tUSDC/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Wallet"));
    expect(tradingThrough()).toBeNull();
  });

  it("sends orders from the wallet again when the page closes", () => {
    const quantum = randomAddress();
    const { unmount } = show(<TradeFrom quantum={quantum} />);
    fireEvent.click(screen.getByLabelText("Quantum account"));
    unmount();
    expect(tradingThrough()).toBeNull();
  });
});

describe("allowing a market for the everyday key", () => {
  const account = randomAddress();
  const market = randomAddress();

  it("signs allowMarket with the master secret and counts it done from the account's log", async () => {
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [
        {
          address: account,
          topics: encodeEventTopics({
            abi: quantumAccountAbi,
            eventName: "Executed",
            args: { leaf: 2n, target: account },
          }),
          data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }], [0n, true]),
        },
      ],
    });
    show(<AllowMarket account={account} market={market} />);
    expect(screen.getByRole("heading", { name: "Allow this market" })).toBeTruthy();
    expect(screen.getByText(/Sign from one browser at a time/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Master secret"), {
      target: { value: `0x${"11".repeat(32)}` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign and allow" }));
    expect(await screen.findByText("Market allowed.")).toBeTruthy();
    const [, , signedFor, , call] = lib.signAndSend.mock.calls[0]!;
    expect(signedFor).toBe(account);
    expect(call.target).toBe(account);
    expect(decodeFunctionData({ abi: quantumAccountAbi, data: call.data })).toEqual({
      functionName: "allowMarket",
      args: [market],
    });
  });

  it("sends to the account page while another signed message waits for the next key", async () => {
    const store = memoryPendingStore();
    setQuantumStores({ pending: store, trees: memoryTreeCache() });
    await store.add(pendingKey(99801, account as Address, ROOT, 2), {
      chainId: 99801,
      account,
      root: ROOT,
      leaf: 2,
      target: account,
      value: 0n,
      gas: 1n,
      data: "0x",
      digest: ROOT,
      pqSig: "0x01",
    });
    show(<AllowMarket account={account} market={market} />);
    expect(await screen.findByText(/A signed message is waiting/)).toBeTruthy();
    expect(screen.queryByLabelText("Master secret")).toBeNull();
  });
});
