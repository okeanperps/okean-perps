import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
type Indexer = { byAddress: Map<string, IndexedMarket> | undefined; unavailable: boolean };

const state: { chain: Chain; indexer: Indexer } = {
  chain: { isPending: true, isError: false, data: undefined, refetch: async () => undefined },
  indexer: { byAddress: undefined, unavailable: true },
};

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
    show({ data: [marketRow({ tier: "standard", priceStatus: "closeOnly" })] });
    const row = screen.getAllByRole("row")[1]!;
    const cells = within(row);
    expect(cells.getByRole("rowheader").textContent).toMatch(/TKN.*Standard.*Close only/);
    expect(row.textContent).toContain("Long 1,000.00");
    expect(row.textContent).toContain("Short 400.00");
    expect(row.textContent).toContain("2,000.00");
    expect(cells.getByRole("meter").getAttribute("aria-valuenow")).toBe("25");
    expect(cells.getAllByText("n/a")).toHaveLength(2);
    expect(screen.getByText(/indexer, which is unavailable/)).toBeTruthy();
    const sort = screen.getByRole("combobox", { name: "Sort by" });
    expect(within(sort).getByRole("option", { name: "Volume 24 h" })).toHaveProperty(
      "disabled",
      true,
    );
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
