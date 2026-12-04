import type { IndexedMarket } from "./indexer";
import type { MarketRow } from "./markets";

/** A chain row with the indexer's figures for the same market, when it has them. */
export interface MarketView {
  row: MarketRow;
  indexed: IndexedMarket | undefined;
}

export type MarketSort = "openInterest" | "volume" | "newest";

export function joinIndexed(
  rows: readonly MarketRow[],
  byAddress: ReadonlyMap<string, IndexedMarket> | undefined,
): MarketView[] {
  return rows.map((row) => ({ row, indexed: byAddress?.get(row.address.toLowerCase()) }));
}

function openInterest(view: MarketView): bigint {
  return view.row.ok ? view.row.longOpenInterest + view.row.shortOpenInterest : -1n;
}

function volume(view: MarketView): bigint {
  const stats = view.indexed?.stats;
  return stats ? BigInt(stats.volume24h) : -1n;
}

function compareDesc(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? -1 : 1;
}

/**
 * Filters out replaced markets unless asked, then sorts. Unreadable rows and rows without the
 * figure sorted by go last; ties fall back to newest first.
 */
export function arrangeMarkets(
  views: readonly MarketView[],
  sort: MarketSort,
  showReplaced: boolean,
): MarketView[] {
  const kept = views.filter((v) => showReplaced || !v.row.ok || v.row.active);
  const newest = (a: MarketView, b: MarketView) => b.row.index - a.row.index;
  const by =
    sort === "openInterest"
      ? (a: MarketView, b: MarketView) => compareDesc(openInterest(a), openInterest(b))
      : sort === "volume"
        ? (a: MarketView, b: MarketView) => compareDesc(volume(a), volume(b))
        : () => 0;
  return [...kept].sort((a, b) => by(a, b) || newest(a, b));
}

export function replacedCount(views: readonly MarketView[]): number {
  return views.filter((v) => v.row.ok && !v.row.active).length;
}
