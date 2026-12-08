import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FEW_MARKETS } from "@/components/LaunchablePoolsSlot";
import { MarketsSection } from "@/components/MarketsSection";
import type { IndexedMarket } from "@/lib/indexer";
import type { MarketRow } from "@/lib/markets";
import { indexedMarket, marketRow, randomAddress, USDC, marginTokenRead } from "./fixtures";

type Chain = {
  isPending: boolean;
  isError: boolean;
  data: MarketRow[] | undefined;
  refetch: () => Promise<unknown>;
};
type Indexer = {
  byAddress: Map<string, IndexedMarket> | undefined;
  unavailable: boolean;
  configured?: boolean;
};

const state: { chain: Chain; indexer: Indexer } = {
  chain: { isPending: true, isError: false, data: undefined, refetch: async () => undefined },
  indexer: { byAddress: undefined, unavailable: true },
};

// Pools that could become markets, as the live read finds them; none unless a test sets some.
const pools = vi.hoisted(() => ({ listed: 0 }));
vi.mock("@/hooks/useLaunchablePools", () => ({
  useLaunchablePools: () => ({
    listed: pools.listed,
    found: pools.listed,
    guarded: undefined,
    tiersError: false,
    isPending: true,
    isError: false,
    data: undefined,
    refetch: async () => undefined,
  }),
}));

vi.mock("@/hooks/useMarkets", () => ({
  useChainMarkets: () => state.chain,
  useIndexedMarkets: () => state.indexer,
}));

function show(chain: Partial<Chain>, indexer: Partial<Indexer> = {}) {
  state.chain = { ...state.chain, isPending: false, ...chain };
  state.indexer = { ...state.indexer, ...indexer };
  return render(<MarketsSection factory={randomAddress()} />);
}

beforeEach(() => {
  pools.listed = 0;
  // The margin token as the testnet factory names it, once the page has read it.
  marginTokenRead("USDC");
  state.chain = {
    isPending: true,
    isError: false,
    data: undefined,
    refetch: async () => undefined,
  };
  state.indexer = { byAddress: undefined, unavailable: true };
});

describe("MarketsSection", () => {
  it("says it is reading while the first answer is pending", () => {
    render(<MarketsSection factory={randomAddress()} />);
    expect(screen.getByRole("status").textContent).toMatch(/Reading markets/);
  });

  it("offers a retry when the chain does not answer", () => {
    const refetch = vi.fn(async () => undefined);
    show({ isError: true, data: undefined, refetch });
    expect(screen.getByRole("alert").textContent).toMatch(/did not answer/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("explains an empty market list", () => {
    show({ data: [] });
    expect(screen.getByText(/No markets yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows live figures and marks indexer figures n/a when it is down", () => {
    show(
      { data: [marketRow({ tier: "standard", priceStatus: "closeOnly" })] },
      { configured: true },
    );
    const row = screen.getAllByRole("row")[1]!;
    const cells = within(row);
    expect(cells.getByRole("rowheader").textContent).toMatch(/TKN.*Standard.*Close only/);
    expect(row.textContent).toContain("Long 1,000.00");
    expect(row.textContent).toContain("Short 400.00");
    expect(row.textContent).toContain("2,000.00");
    expect(cells.getByRole("meter").getAttribute("aria-valuenow")).toBe("25");
    expect(cells.getAllByText("n/a")).toHaveLength(2);
    expect(
      screen.getByText(
        "24 h change and volume come from the indexer, which is unavailable right now. Everything else is read live from Elysium testnet.",
      ),
    ).toBeTruthy();
    const sort = screen.getByRole("combobox", { name: "Sort by" });
    expect(within(sort).getByRole("option", { name: "Volume 24 h" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("says 24 h figures are not on the site yet where the network has no indexer", () => {
    show({ data: [marketRow()] }, { configured: false });
    expect(
      screen.getByText(
        "24 h change and volume are not on the site yet. Everything else is read live from Elysium testnet.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/unavailable right now/)).toBeNull();
  });

  it("adds 24 h change and volume from the indexer", () => {
    const row = marketRow();
    const byAddress = new Map([
      [
        row.address.toLowerCase(),
        indexedMarket(row, { priceChange24h: "-31500000000000000", volume24h: "12345670000" }),
      ],
    ]);
    show({ data: [row] }, { byAddress, unavailable: false });
    const tableRow = screen.getAllByRole("row")[1]!;
    expect(tableRow.textContent).toContain("−3.15%");
    expect(tableRow.textContent).toContain("12,345.67");
    expect(screen.getByText(/read live from Elysium testnet/)).toBeTruthy();
  });

  it("explains a market that could not be read", () => {
    show({ data: [{ ok: false, address: randomAddress(), index: 0 }] });
    expect(screen.getByText(/could not be read just now/)).toBeTruthy();
  });

  it("hides replaced markets until asked", () => {
    show({
      data: [
        marketRow({ index: 1, symbol: "NEW" }),
        marketRow({ index: 0, symbol: "OLD", active: false, longOpenInterest: 1n * USDC }),
      ],
    });
    expect(screen.queryByText("OLD")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Show replaced markets \(1\)/ }));
    expect(screen.getByText("OLD")).toBeTruthy();
    expect(screen.getByText("Replaced")).toBeTruthy();
  });

  it("keeps the last list and says so when a refresh fails", () => {
    show({ isError: true, data: [marketRow()] });
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText(/Showing the last update/)).toBeTruthy();
  });
});

describe("pools that can become markets, on the markets list", () => {
  const POOLS = "Pools that can become markets";

  it("come after the real markets", async () => {
    pools.listed = 3;
    show({ data: [marketRow()] });
    const poolsHeading = await screen.findByRole("heading", { name: POOLS });
    const marketsHeading = screen.getByRole("heading", { name: "Markets" });
    expect(
      marketsHeading.compareDocumentPosition(poolsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("table").compareDocumentPosition(poolsHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("show under an empty market list too", async () => {
    pools.listed = 3;
    show({ data: [] });
    expect(await screen.findByRole("heading", { name: POOLS })).toBeTruthy();
    expect(screen.getByText(/No markets yet/)).toBeTruthy();
  });

  it("wait for the markets to load first", async () => {
    pools.listed = 3;
    render(<MarketsSection factory={randomAddress()} />);
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole("heading", { name: POOLS })).toBeNull();
  });

  it("are not listed once a network has markets enough", async () => {
    pools.listed = 3;
    show({ data: Array.from({ length: FEW_MARKETS }, () => marketRow()) });
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole("heading", { name: POOLS })).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(FEW_MARKETS + 1);
  });

  it("load only when their place comes near the screen", async () => {
    pools.listed = 3;
    let reach: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof reach) {
          reach = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      show({ data: [] });
      await new Promise((done) => setTimeout(done, 50));
      expect(screen.queryByRole("heading", { name: POOLS })).toBeNull();
      act(() => reach!([{ isIntersecting: true }]));
      expect(await screen.findByRole("heading", { name: POOLS })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
