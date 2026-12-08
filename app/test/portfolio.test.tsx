import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PortfolioView } from "@/components/PortfolioView";
import type { AccountPosition, AccountState } from "@/lib/account";
import type { MarketInfo } from "@/lib/markets";
import { randomAddress, USDC, WAD, marginTokenRead } from "./fixtures";

const push = vi.fn();
const state: {
  query: string;
  connection: { status: string; address?: Address };
  account: { isPending: boolean; isError: boolean; data?: AccountState; refetch: () => void };
} = {
  query: "",
  connection: { status: "disconnected" },
  account: { isPending: true, isError: false, refetch: () => undefined },
};

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  useRouter: () => ({ push }),
  usePathname: () => "/portfolio/",
}));
const indexer = vi.hoisted(() => ({ configured: true }));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
vi.mock("@/hooks/useAccount", () => ({
  useAccountState: () => state.account,
  useUsdcAddress: () => ({ data: undefined }),
  useUsdcFunds: () => ({ data: { balance: 5_000n * USDC, allowance: 0n } }),
  useAccountHistory: () => ({ unavailable: true, configured: indexer.configured }),
}));
vi.mock("@/lib/tx", () => ({
  CLOSE_SLIPPAGE_BPS: 100n,
  previewClose: async () => ({
    fillPrice: 2n * WAD,
    realizedPnl: 40n * USDC,
    profitPaid: 40n * USDC,
    tradingFee: 1_200_000n,
    skewFee: 0n,
    limitPrice: (198n * WAD) / 100n,
  }),
  closePosition: vi.fn(),
  depositMargin: vi.fn(),
  withdrawMargin: vi.fn(),
  approveUsdc: vi.fn(),
}));

function info(): MarketInfo {
  return {
    address: randomAddress(),
    index: 0,
    pool: randomAddress(),
    token: randomAddress(),
    adapter: randomAddress(),
    tier: "guarded",
    creator: randomAddress(),
    createdAt: 1n,
    symbol: "TKN",
  };
}

function position(overrides: Partial<AccountPosition> = {}): AccountPosition {
  return {
    market: info(),
    size: 10n * WAD,
    entryPrice: WAD,
    margin: 500n * USDC,
    equity: 540n * USDC,
    maintenance: 33n * USDC,
    withdrawable: 200n * USDC,
    pendingFunding: 0n,
    liquidatable: false,
    liquidationPrice: WAD / 2n,
    markPrice: 2n * WAD,
    priceStatus: "live",
    windDownOpensAt: null,
    ...overrides,
  };
}

function show(account: Partial<AccountState> = {}) {
  state.account = {
    isPending: false,
    isError: false,
    refetch: () => undefined,
    data: { positions: [], liquidity: [], unreadable: [], ...account },
  };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PortfolioView factory={randomAddress()} />
    </QueryClientProvider>,
  );
}

const me = randomAddress();

beforeEach(() => {
  // The margin token as the testnet factory names it, once the page has read it.
  marginTokenRead("USDC");
  push.mockReset();
  state.query = "";
  state.connection = { status: "connected", address: me };
});

describe("PortfolioView", () => {
  it("asks for a wallet, and offers any address read only", () => {
    state.connection = { status: "disconnected" };
    show();
    expect(screen.getByText(/Connect a wallet to see your positions/)).toBeTruthy();
    const input = screen.getByLabelText("View any address, read only");
    fireEvent.change(input, { target: { value: "0x1234" } });
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Enter an address/);
    const other = randomAddress();
    fireEvent.change(input, { target: { value: other.toLowerCase() } });
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(push).toHaveBeenCalledWith(`/portfolio/?account=${other}`);
  });

  it("says history is not on the site yet where the network has no indexer", () => {
    indexer.configured = false;
    try {
      show({ positions: [position()] });
      expect(screen.getByText(/History is not on the site yet/)).toBeTruthy();
      expect(screen.queryByText(/unavailable right now/)).toBeNull();
      expect(screen.getByText(/positions and exits above are read from the chain/)).toBeTruthy();
    } finally {
      indexer.configured = true;
    }
  });

  it("keeps close and margin actions with the indexer down", async () => {
    show({ positions: [position()] });
    const card = screen.getByRole("listitem");
    expect(card.textContent).toContain("Long 10.0000");
    expect(card.textContent).toContain("+40.00 USDC");
    expect(screen.getByText("Liquidation price").nextSibling?.textContent).toBe(
      "At or below 0.50000",
    );
    expect(within(card).getByRole("button", { name: "Add margin" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Withdraw margin" })).toBeTruthy();
    expect(screen.getByText(/History is unavailable right now/)).toBeTruthy();
    expect(screen.getByText(/positions and exits above are read from the chain/)).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "Close" }));
    const hint = await screen.findByText(
      (_, el) => el?.tagName === "P" && /^Fills no lower/.test(el.textContent ?? ""),
    );
    expect(hint.textContent).toContain("1.9800");
    expect(screen.getByText("Realized PnL").nextSibling?.textContent).toBe("+40.00 USDC");
    expect(screen.getByText("Trading fee").nextSibling?.textContent).toBe("1.20 USDC");
    expect(screen.getByRole("button", { name: "Close position" })).toBeTruthy();
  });

  it("shows another account read only, with a close preview but no actions", async () => {
    const other = randomAddress();
    state.query = `account=${other}`;
    show({ positions: [position({ size: -3n * WAD })] });
    expect(screen.getByText("Read only")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add margin" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(
      await screen.findByText(
        (_, el) => el?.tagName === "P" && /^Fills no higher/.test(el.textContent ?? ""),
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close position" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to my account" }));
    expect(push).toHaveBeenCalledWith("/portfolio/");
  });

  it("warns when a position can be liquidated", () => {
    show({ positions: [position({ liquidatable: true })] });
    expect(screen.getByRole("alert").textContent).toMatch(/anyone can liquidate/);
  });

  it("says what a liquidation charges and who it pays, as the contracts set it", () => {
    show({ positions: [position({ liquidatable: true })] });
    expect(
      screen.getByText(/A liquidation charges a fee of 1% of the size it closes/).textContent,
    ).toBe(
      "A liquidation charges a fee of 1% of the size it closes, at the mark, from your margin: half goes to whoever liquidates, up to 100.00 USDC, and the rest to insurance. If your margin cannot pay the fee, insurance pays the liquidator instead: the fee that was due, at most 5.00 USDC.",
    );
  });

  it("tells a holder in a winding-down market when anyone may close the position", () => {
    show({ positions: [position({ windDownOpensAt: 1_796_306_700n })] });
    expect(screen.getByText(/This market is winding down/).textContent).toBe(
      "This market is winding down: you can reduce or close this position, but not add to it. From 2026-12-03 14:05 UTC, anyone can close it, at the price your own close would get, with no fees.",
    );
  });

  it("shows liquidity shares that were written off as zero", () => {
    show({
      liquidity: [{ market: info(), shares: 0n, value: 0n, request: null, writtenOff: true }],
    });
    expect(screen.getByText("Shares").nextSibling?.textContent).toBe("0.0000");
    expect(screen.getByText(/written off when the vault.s liquidity fell to zero/)).toBeTruthy();
  });

  it("shows margin left after a close, with withdraw but no close", () => {
    show({ positions: [position({ size: 0n, margin: 75n * USDC, withdrawable: 75n * USDC })] });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw margin" }));
    fireEvent.click(screen.getByRole("button", { name: "Max" }));
    expect((screen.getByLabelText("Amount (USDC)") as HTMLInputElement).value).toBe("75");
  });

  it("checks margin amounts before anything is sent", () => {
    show({ positions: [position()] });
    fireEvent.click(screen.getByRole("button", { name: "Add margin" }));
    expect(screen.getByText(/Wallet balance: 5,000.00 USDC/)).toBeTruthy();
    const input = screen.getByLabelText("Amount (USDC)");
    fireEvent.change(input, { target: { value: "100" } });
    expect(screen.getByText(/first allow the market/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "6000" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add margin" })[1]!);
    expect(screen.getByRole("alert").textContent).toBe("That is more than available.");
  });

  it("lists vault shares with the withdrawal window in UTC", () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    show({
      liquidity: [
        {
          market: info(),
          shares: 300n * USDC,
          value: 310n * USDC,
          writtenOff: false,
          request: {
            shares: 100n * USDC,
            availableAt: now + 3_700n,
            closesAt: now + 3_700n + 172_800n,
          },
        },
      ],
    });
    expect(screen.getByText("TKN vault")).toBeTruthy();
    expect(screen.getByText("300.0000")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the TKN vault" })).toBeTruthy();
    expect(
      screen.getByText(/100.0000 shares open for withdrawal at .* UTC, in 1 h 1 m/),
    ).toBeTruthy();
  });

  it("says so when the link holds a bad address", () => {
    state.query = "account=0xnope";
    show();
    expect(screen.getByRole("alert").textContent).toBe("The address in this link is not valid.");
  });
});
