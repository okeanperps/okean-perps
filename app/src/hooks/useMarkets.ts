"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { publicClient } from "@/lib/client";
import { getIndexedMarkets, indexerConfigured, type IndexedMarket } from "@/lib/indexer";
import { readMarkets } from "@/lib/markets";

/** Live market list from the chain, refreshed every few seconds. */
export function useChainMarkets(factory: Address) {
  return useQuery({
    queryKey: ["chain", "markets", factory],
    queryFn: () => readMarkets(publicClient, factory),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * 24 h figures from the indexer, keyed by lowercase market address. `unavailable` is true when no
 * indexer is configured or it cannot answer; the market list works without it.
 */
export function useIndexedMarkets() {
  const configured = indexerConfigured();
  const query = useQuery({
    queryKey: ["indexer", "markets"],
    queryFn: ({ signal }) => getIndexedMarkets(signal),
    enabled: configured,
    refetchInterval: 30_000,
    retry: 1,
    select: (data) =>
      new Map<string, IndexedMarket>(data.markets.map((m) => [m.address.toLowerCase(), m])),
  });
  return {
    byAddress: query.data,
    unavailable: !configured || query.isError,
  };
}
