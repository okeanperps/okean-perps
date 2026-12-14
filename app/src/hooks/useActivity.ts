"use client";

import { useQueries } from "@tanstack/react-query";
import type { Address } from "viem";
import { ACTIVITY_LIMIT, getActivity, getIndexedMarkets, type ActivityItem } from "@/lib/indexer";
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
  return (item: NetworkActivity): { token: Address | undefined; symbol: string | null } => {
    const token = tokenOf(item);
    const found = symbols[networks.indexOf(item.network)]?.data;
    return { token, symbol: (token && found?.get(token.toLowerCase())) ?? null };
  };
}
