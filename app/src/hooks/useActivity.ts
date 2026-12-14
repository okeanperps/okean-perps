"use client";

import { useQueries } from "@tanstack/react-query";
import { clientFor } from "@/lib/client";
import { factoryFor } from "@/lib/contracts";
import { ACTIVITY_LIMIT, getActivity, type ActivityItem } from "@/lib/indexer";
import { readMarkets } from "@/lib/markets";
import type { NetworkKey } from "@/lib/network";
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
 * Token symbols for each of `networks`, by lowercase market and token address, from the same
 * market reads the market lists make. Missing until they arrive, or for a market launched since.
 */
export function useMarketSymbols(networks: readonly NetworkKey[]) {
  const withFactory = networks.flatMap((network) => {
    const factory = factoryFor(network);
    return factory ? [{ network, factory }] : [];
  });
  const results = useQueries({
    queries: withFactory.map(({ network, factory }) => ({
      queryKey: ["chain", network, "markets", factory],
      queryFn: () => readMarkets(clientFor(network), factory),
      refetchInterval: 15_000,
      refetchIntervalInBackground: false,
    })),
  });
  const symbols = new Map<NetworkKey, Map<string, string>>();
  withFactory.forEach(({ network }, i) => {
    const map = new Map<string, string>();
    for (const m of results[i]?.data ?? []) {
      if (!m.ok || m.symbol === null) continue;
      map.set(m.address.toLowerCase(), m.symbol);
      map.set(m.token.toLowerCase(), m.symbol);
    }
    symbols.set(network, map);
  });
  return (network: NetworkKey) => symbols.get(network) ?? new Map<string, string>();
}
