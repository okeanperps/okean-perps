import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TradeView } from "@/components/TradeView";
import type { AccountPosition } from "@/lib/account";
import type { Candle } from "@/lib/indexer";
import type { TradeMarket } from "@/lib/trade";
import { marketRow, randomAddress, USDC, WAD, marginTokenRead } from "./fixtures";

const state: {
  query: string;
  connection: { status: string; address?: Address };
  market: { isPending: boolean; isError: boolean; data?: TradeMarket | null; refetch: () => void };
  account: { isPending: boolean; data?: { position: AccountPosition | null; backer: boolean } };
  preview: { data?: unknown; isError: boolean };
  liquidation: { data?: bigint | null };
  candles: {
    unavailable: boolean;
    configured?: boolean;
    isPending: boolean;
    data?: { candles: Candle[] };
  };
  trades: { unavailable: boolean; configured: boolean };
  updates: { isPending: boolean; isError: boolean; data?: { time: number; price: bigint }[] };
  markets: { isPending: boolean; isError: boolean; data?: unknown[] };
  openAccounts: {
    isPending: boolean;
    unavailable: boolean;
    data?: { accounts: Address[]; complete: boolean };
  };
} = {
  query: "",
  connection: { status: "disconnected" },
  market: { isPending: true, isError: false, refetch: () => undefined },
  account: { isPending: false },
  preview: { isError: false },
  liquidation: {},
  candles: { unavailable: true, isPending: false },
  trades: { unavailable: true, configured: false },
  updates: { isPending: false, isError: false, data: [] },
  markets: { isPending: false, isError: false, data: [] },
  openAccounts: { isPending: false, unavailable: true },
};
const writes = vi.hoisted(() => ({
  startWindDown: vi.fn(async () => {
    throw new Error("stopped in test");
  }),
  closeExpired: vi.fn(async () => {
    throw new Error("stopped in test");
  }),
}));
const previewCalls: { enabled: boolean }[] = [];

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  usePathname: () => "/markets/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
vi.mock("@/hooks/useMarkets", () => ({ useChainMarkets: () => state.markets }));
vi.mock("@/hooks/useLaunchablePools", () => ({
  useLaunchablePools: () => ({
    listed: 2,
    found: 2,
    guarded: undefined,
    tiersError: false,
    isPending: true,
    isError: false,
    data: undefined,
    refetch: async () => undefined,
  }),
}));
vi.mock("@/hooks/useTrade", () => ({
  useTradeMarket: () => state.market,
  useTradeAccount: () => state.account,
  useTradePreview: (_m: Address, _a: Address, _d: bigint, _l: bigint, enabled: boolean) => {
    previewCalls.push({ enabled });
    return enabled ? state.preview : { data: undefined, isError: false };
  },
  useLiquidationAfter: () => state.liquidation,
}));
vi.mock("@/hooks/useIndexer", () => ({
  useCandles: () => state.candles,
  usePriceUpdates: () => state.updates,
  useMarketTrades: () => state.trades,
}));
vi.mock("@/hooks/useAccount", () => ({
  useUsdcAddress: () => ({ data: undefined }),
  useUsdcFunds: () => ({ data: { balance: 5_000n * USDC, allowance: 0n } }),
}));
vi.mock("@/lib/tx", () => ({
  approveUsdc: vi.fn(),
  depositMargin: vi.fn(),
  openTrade: vi.fn(),
  withdrawMargin: vi.fn(),
  closePosition: vi.fn(),
  previewClose: vi.fn(),
  startWindDown: writes.startWindDown,
  closeExpired: writes.closeExpired,
  CLOSE_SLIPPAGE_BPS: 100n,
}));
vi.mock("@/hooks/useWindDown", () => ({ useOpenAccounts: () => state.openAccounts }));

function tradeMarket(overrides: Partial<TradeMarket> = {}): TradeMarket {
  return {
    info: {
      address: randomAddress(),
      index: 0,
      pool: randomAddress(),
      token: randomAddress(),
      adapter: randomAddress(),
      tier: "guarded",
      creator: randomAddress(),
      createdAt: 1n,
      symbol: "TKN",
    },
    params: {
      maxLeverage: 3n,
      maintenanceMarginBps: 1667n,
      skewCapRatioBps: 5000n,
      maxFundingBpsPerHour: 10n,
      maxSkewFeeBps: 50n,
      minCreatorStake: 2000n * USDC,
      liquidationTargetBps: 2500n,
      minPoolAge: 86_400n,
      minMoveCost: 10_000n * USDC,
      openInterestShareBps: 2500n,
      moveCapBps: 100n,
    },
    active: true,
    price: 2n * WAD,
    priceTime: BigInt(Math.floor(Date.now() / 1000)) - 30n,
    priceStatus: "live",
    reference: 2n * WAD,
    moveCapBps: 100n,
    longSize: 100n * WAD,
    shortSize: 0n,
    openInterestCap: 5_000n * USDC,
    skewCap: 1_000n * USDC,
    fundingRate: 25n * 10n ** 13n,
    maxLeverageBps: { long: 25_000n, short: 30_000n },
    haircutRatio: WAD,
    tradingFeeBps: 6n,
    minPositionNotional: 10n * USDC,
    windDownOpensAt: null,
    ...overrides,
  };
}

/** An account with `margin` in the market and no position. */
function positionWith(margin: bigint) {
  return {
    market: tradeMarket().info,
    size: 0n,
    entryPrice: 0n,
    margin,
    equity: margin,
    maintenance: 0n,
    withdrawable: margin,
    pendingFunding: 0n,
    liquidatable: false,
    liquidationPrice: null,
    markPrice: 2n * WAD,
    priceStatus: "live" as const,
    windDownOpensAt: null,
  };
}

function show(market = tradeMarket()) {
  state.query = `market=${market.info.address}`;
  state.market = { isPending: false, isError: false, data: market, refetch: () => undefined };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TradeView factory={randomAddress()} />
    </QueryClientProvider>,
  );
}

const me = randomAddress();

beforeEach(() => {
  // The margin token as the testnet factory names it, once the page has read it.
  marginTokenRead("USDC");
  previewCalls.length = 0;
  state.connection = { status: "connected", address: me };
  state.account = { isPending: false, data: { position: null, backer: false } };
  state.preview = { isError: false };
  state.liquidation = {};
  state.candles = { unavailable: true, isPending: false };
  state.trades = { unavailable: true, configured: false };
  state.updates = { isPending: false, isError: false, data: [] };
  state.openAccounts = { isPending: false, unavailable: true };
  writes.startWindDown.mockClear();
  writes.closeExpired.mockClear();
});

describe("trade page", () => {
  it("shows the market's live views: funding, leverage per side and the update cap", () => {
    show();
    const figure = (label: string) => screen.getByText(label).nextSibling?.textContent;
    expect(figure("Funding")).toBe("0.0250% per hour, longs pay");
    expect(figure("Max leverage, long / short")).toBe("2.5x / 3.0x");
    expect(figure("Most one update may move")).toBe("1.00%");
    expect(figure("Price updated")).toMatch(/s ago$/);
  });

  it("bounds leverage by the market's live limit for the side chosen", () => {
    show();
    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("max")).toBe("25000");
    fireEvent.click(screen.getByRole("radio", { name: "Short" }));
    expect(screen.getByRole("slider").getAttribute("max")).toBe("30000");
  });

  it("works out the margin to add as the market does, then estimates until it simulates", () => {
    state.liquidation = { data: (WAD * 14n) / 10n };
    show();
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "100" } });
    // 100 more tokens long at 2 USDC on a book already 100 long: the skew goes from 200 to 400
    // USDC of a 1,000 USDC cap, so the longs' leverage steps down from 2.5x to 2.2x with the
    // trade itself. 400 USDC on 2.2x is 90.909091, plus a 0.12 trading fee and a 0.30 skew fee:
    // 91.329091, and 2% more for a price that moves, rounded up to the cent.
    expect((screen.getByLabelText("Margin to add (USDC)") as HTMLInputElement).value).toBe("93.16");
    expect(screen.getByText("Fill price").nextSibling?.textContent).toBe("about 2.0000");
    expect(screen.getByText("Liquidation price after").nextSibling?.textContent).toBe("1.4000");
    expect(screen.getByText(/simulates the trade again before your wallet/)).toBeTruthy();
    // The market is asked at once, margin or not.
    expect(previewCalls.at(-1)).toEqual({ enabled: true });
  });

  it("takes the margin the market itself asks, from its own simulation", () => {
    // The market reports it needs 95 USDC of margin after fees and has 0 towards it.
    state.preview = { isError: false, data: { ok: false, required: 95n * USDC, available: 0n } };
    show();
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "100" } });
    // 95 asked, plus the 0.12 trading fee and 0.30 skew fee: 95.42, and 2% more: 97.3284.
    expect((screen.getByLabelText("Margin to add (USDC)") as HTMLInputElement).value).toBe("97.33");
    expect(screen.getByText(/The market asks 95.00 USDC of margin/)).toBeTruthy();
  });

  it("adds only what the market says it is short of once the margin covers the fees", () => {
    state.account = {
      isPending: false,
      data: { position: positionWith(50n * USDC), backer: false },
    };
    state.preview = {
      isError: false,
      data: { ok: false, required: 95n * USDC, available: 49_580_000n },
    };
    show();
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "100" } });
    // 95 - 49.58 = 45.42 short, and 2% of the 95.42 asked: 47.3284.
    expect((screen.getByLabelText("Margin to add (USDC)") as HTMLInputElement).value).toBe("47.33");
  });

  it("shows the market's own simulation once the margin is already in", () => {
    state.account = {
      isPending: false,
      data: {
        position: {
          market: tradeMarket().info,
          size: 0n,
          entryPrice: 0n,
          margin: 500n * USDC,
          equity: 500n * USDC,
          maintenance: 0n,
          withdrawable: 500n * USDC,
          pendingFunding: 0n,
          liquidatable: false,
          liquidationPrice: null,
          markPrice: 2n * WAD,
          priceStatus: "live",
          windDownOpensAt: null,
        },
        backer: false,
      },
    };
    state.preview = {
      isError: false,
      data: {
        ok: true,
        result: {
          fillPrice: (WAD * 201n) / 100n,
          realizedPnl: 0n,
          profitPaid: 0n,
          tradingFee: 121_000n,
          skewFee: 300_000n,
        },
      },
    };
    show();
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "100" } });
    expect(previewCalls.at(-1)).toEqual({ enabled: true });
    expect(screen.getByText("Fill price").nextSibling?.textContent).toBe("2.0100");
    expect(screen.getByText("Skew fee").nextSibling?.textContent).toBe("0.30 USDC");
    // Test USDC has no value: the testnet build's order form has no risk notice.
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("explains why a backer, a missing wallet or a closed price cannot open", () => {
    state.account = { isPending: false, data: { position: null, backer: true } };
    const { unmount } = show();
    expect(screen.getByText(/backs this market/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Buy / Long" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    unmount();

    state.account = { isPending: false, data: { position: null, backer: false } };
    show(tradeMarket({ priceStatus: "closeOnly" }));
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "10" } });
    expect(screen.getByText(/closed while the price is close only/)).toBeTruthy();
  });

  it("asks for a wallet without one", () => {
    state.connection = { status: "disconnected" };
    show();
    expect(screen.getAllByText(/Connect a wallet to trade/)).toHaveLength(2);
  });

  it("draws candles from the indexer, and chain price updates without it", () => {
    state.candles = {
      unavailable: false,
      isPending: false,
      data: {
        candles: [
          { time: 0, open: "1", high: "3", low: "1", close: "2", volume: "5", trades: 1 },
          { time: 3600, open: "2", high: "2", low: "1", close: "1", volume: "0", trades: 0 },
        ].map((c) => ({
          ...c,
          open: (BigInt(c.open) * WAD).toString(),
          high: (BigInt(c.high) * WAD).toString(),
          low: (BigInt(c.low) * WAD).toString(),
          close: (BigInt(c.close) * WAD).toString(),
        })),
      },
    };
    const { unmount } = show();
    expect(screen.getByRole("img", { name: "Mark price (USDC per token)" })).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Legend" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    unmount();

    state.candles = { unavailable: true, isPending: false };
    state.updates = {
      isPending: false,
      isError: false,
      data: [
        { time: 10, price: WAD },
        { time: 20, price: 2n * WAD },
      ],
    };
    show();
    expect(screen.getByText(/latest accepted price updates, read from the chain/)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Accepted price (USDC per token)" })).toBeTruthy();
  });

  it("says candles and trade history are not on the site yet where there is no indexer", () => {
    state.candles = { unavailable: true, configured: false, isPending: false };
    state.trades = { unavailable: true, configured: false };
    show();
    expect(
      screen.getByText(/Candles are not on the site yet\. Below are this market/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Trade history is not on the site yet. Orders, closing and margin on this page read the chain and work as normal.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/unavailable right now/)).toBeNull();
  });

  it("says a configured indexer that does not answer is unavailable right now", () => {
    state.candles = { unavailable: true, configured: true, isPending: false };
    state.trades = { unavailable: true, configured: true };
    show();
    expect(
      screen.getByText(/Candles come from the indexer, which is unavailable right now\./),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Trade history comes from the indexer, which is unavailable right now. Orders, closing and margin on this page read the chain and work as normal.",
      ),
    ).toBeTruthy();
  });

  it("offers live markets to pick from without a market in the link", () => {
    state.query = "";
    const row = marketRow({ symbol: "PICK" });
    state.markets = { isPending: false, isError: false, data: [row, marketRow({ active: false })] };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TradeView factory={randomAddress()} />
      </QueryClientProvider>,
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent).toContain("PICK");
  });
});

const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000));

function long(market: TradeMarket, size: bigint): AccountPosition {
  return {
    market: market.info,
    size,
    entryPrice: 2n * WAD,
    margin: 500n * USDC,
    equity: 500n * USDC,
    maintenance: 0n,
    withdrawable: 0n,
    pendingFunding: 0n,
    liquidatable: false,
    liquidationPrice: null,
    markPrice: 2n * WAD,
    priceStatus: "live",
    windDownOpensAt: market.windDownOpensAt,
  };
}

describe("a market winding down", () => {
  it("says it is close-only, counts down to the public close, and refuses a new position", () => {
    show(tradeMarket({ windDownOpensAt: nowSeconds() + 7n * 86_400n }));
    const banner = screen.getByRole("region", { name: "This market is winding down" });
    expect(banner.textContent).toMatch(/opening a position, adding to one and depositing/);
    expect(banner.textContent).toMatch(/Time left: (7 d 00 h 00 m 00 s|6 d 23 h 59 m \d\d s)/);
    expect(screen.getAllByText("Winding down").length).toBeGreaterThan(0);
    expect(screen.getByText(/close-only: new positions are closed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Buy / Long" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("heading", { name: "Close expired positions" })).toBeNull();
  });

  it("lets a position shrink with the other side, but not grow or flip", () => {
    const market = tradeMarket({ windDownOpensAt: nowSeconds() + 86_400n });
    state.account = {
      isPending: false,
      data: { position: long(market, 10n * WAD), backer: false },
    };
    show(market);
    const order = () => screen.getByRole("button", { name: /Buy \/ Long|Sell \/ Short/ });
    expect(screen.getByText(/adding to your position is closed/)).toBeTruthy();
    expect(order().hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: "Short" }));
    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "5" } });
    expect(screen.queryByText(/adding to your position is closed/)).toBeNull();
    expect(order().hasAttribute("disabled")).toBe(false);

    fireEvent.change(screen.getByLabelText("Size (TKN)"), { target: { value: "20" } });
    expect(order().hasAttribute("disabled")).toBe(true);
  });

  it("offers its creator the wind-down only behind a permanent confirmation", async () => {
    const market = tradeMarket();
    market.info.creator = me;
    show(market);
    fireEvent.click(screen.getByRole("button", { name: "Start wind-down" }));
    const confirm = screen.getByRole("button", { name: "Start wind-down permanently" });
    expect(screen.getByText(/This cannot be undone/)).toBeTruthy();
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByLabelText("I understand the wind-down is permanent."));
    expect(confirm.hasAttribute("disabled")).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(writes.startWindDown).toHaveBeenCalledWith(market.info.address));
  });

  it("shows nothing of it to others while the market runs", () => {
    show();
    expect(screen.queryByRole("button", { name: "Start wind-down" })).toBeNull();
    expect(screen.queryByRole("region", { name: "This market is winding down" })).toBeNull();
  });

  it("lets anyone close the positions left once the seven days have passed", async () => {
    const [a, b] = [randomAddress(), randomAddress()];
    state.openAccounts = {
      isPending: false,
      unavailable: false,
      data: { accounts: [a, b], complete: true },
    };
    const market = tradeMarket({ windDownOpensAt: nowSeconds() - 60n });
    show(market);
    expect(screen.getByRole("region", { name: "This market is winding down" }).textContent).toMatch(
      /Since \d{4}-\d\d-\d\d \d\d:\d\d UTC, anyone can close any position left/,
    );
    expect(screen.getByText("2 positions are still open.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close expired positions (2)" }));
    await waitFor(() => expect(writes.closeExpired).toHaveBeenCalledWith(market.info.address, a));
  });

  it("closes one account by hand when the indexer cannot list them", async () => {
    const market = tradeMarket({ windDownOpensAt: nowSeconds() - 60n });
    show(market);
    expect(screen.getByText(/comes from the indexer, which is not available/)).toBeTruthy();
    const field = screen.getByLabelText("Account to close");
    fireEvent.change(field, { target: { value: "not an address" } });
    fireEvent.click(screen.getByRole("button", { name: "Close its position" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter an account address.");
    const account = randomAddress();
    fireEvent.change(field, { target: { value: account.toLowerCase() } });
    fireEvent.click(screen.getByRole("button", { name: "Close its position" }));
    await waitFor(() =>
      expect(writes.closeExpired).toHaveBeenCalledWith(market.info.address, account),
    );
  });
});

describe("the market list on the trade page", () => {
  it("lists pools that can become markets after the markets", async () => {
    state.query = "";
    state.markets = { isPending: false, isError: false, data: [] };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TradeView factory={randomAddress()} />
      </QueryClientProvider>,
    );
    const empty = screen.getByText(/No markets yet/);
    const pools = await screen.findByRole("heading", { name: "Pools that can become markets" });
    expect(empty.compareDocumentPosition(pools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
