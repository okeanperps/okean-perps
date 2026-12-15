"use client";

import { useQueries } from "@tanstack/react-query";
import type { Address } from "viem";
import {
  ACTIVITY_LIMIT,
  getActivity,
  getIndexedMarkets,
  isRuneActivity,
  type ActivityItem,
} from "@/lib/indexer";
import type { NetworkKey } from "@/lib/network";
import { tokenSymbolsQuery } from "@/lib/tokenSymbols";
import type { ActivitySources } from "./activitySources";

export const ACTIVITY_POLL_MS = 15_000;

/** One feed item, with the network it happened on. */
export type NetworkActivity = ActivityItem & { network: NetworkKey };

/** Newest first: by time, then block, then position in the block. */
export function newestFirst(a: NetworkActivity, b: NetworkActivity): number {
  return b.time - a.time || b.block - a.block || b.logIndex - a.logIndex;
}

/**
 * The latest launches, trades and liquidations from each source's own indexer, merged newest
 * first, polled while the tab is in view and paused while it is hidden. `unavailable` when there
 * is no source or none of them answers.
 */
export function useActivity(sources: ActivitySources) {
  const results = useQueries({
    queries: sources.networks.map((network) => ({
      queryKey: ["indexer", network, "activity"],
      queryFn: ({ signal }: { signal: AbortSignal }) => getActivity(signal, network),
      retry: 1,
      refetchInterval: ACTIVITY_POLL_MS,
      refetchIntervalInBackground: false,
    })),
  });
  const answered = results.flatMap((r, i) =>
    r.data ? r.data.activity.map((item) => ({ ...item, network: sources.networks[i]! })) : [],
  );
  const anyAnswer = results.some((r) => r.data !== undefined);
  const allFailed = results.every((r) => r.isError && r.data === undefined);
  return {
    items: answered.sort(newestFirst).slice(0, ACTIVITY_LIMIT),
    isPending: !anyAnswer && !allFailed,
    unavailable: sources.networks.length === 0 || (!anyAnswer && allFailed),
  };
}

/**
 * Names for feed items on each of `networks`: the symbol of the market's token, the same read the
 * earnings page makes. A launch names its token; for a trade or liquidation the token comes from
 * the network's indexer, which lists every market with its token. Null until the symbol is read,
 * and when it cannot be.
 */
/** How the feed names an item's market: its token's symbol, once read. */
export interface ItemName {
  token: Address | undefined;
  /** Null while it is being read, or when it cannot be. */
  symbol: string | null;
  /** True while the symbol (or the token it belongs to) is still being read. */
  pending: boolean;
}

export function useItemNames(networks: readonly NetworkKey[], items: readonly NetworkActivity[]) {
  const markets = useQueries({
    queries: networks.map((network) => ({
      queryKey: ["indexer", network, "markets"],
      queryFn: ({ signal }: { signal: AbortSignal }) => getIndexedMarkets(signal, network),
      staleTime: 60_000,
      retry: 1,
    })),
  });
  const tokenOf = (item: NetworkActivity): Address | undefined => {
    if (isRuneActivity(item)) return undefined;
    if (item.kind === "launch") return item.token;
    const listed = markets[networks.indexOf(item.network)]?.data?.markets;
    return listed?.find((m) => m.address.toLowerCase() === item.market.toLowerCase())?.token;
  };
  const symbols = useQueries({
    queries: networks.map((network) =>
      tokenSymbolsQuery(
        network,
        items.flatMap((item) => {
          const token = item.network === network ? tokenOf(item) : undefined;
          return token ? [token] : [];
        }),
      ),
    ),
  });
  return (item: NetworkActivity): ItemName => {
    // A rune item names its rune, as etched: no token to read.
    if (isRuneActivity(item)) return { token: undefined, symbol: item.name, pending: false };
    const at = networks.indexOf(item.network);
    const token = tokenOf(item);
    if (!token) {
      // A trade or liquidation's token comes from the indexer's market list, still on its way.
      const list = markets[at];
      return { token, symbol: null, pending: list !== undefined && list.isPending };
    }
    const read = symbols[at];
    const symbol = read?.data?.get(token.toLowerCase()) ?? null;
    // Not read yet, or read again now that the feed has a new token: neither is a failure.
    const pending =
      symbol === null &&
      read !== undefined &&
      !read.isError &&
      (read.isPending || (read.isPlaceholderData && read.isFetching));
    return { token, symbol, pending };
  };
}
