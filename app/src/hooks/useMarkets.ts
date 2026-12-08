"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { getIndexedMarkets, indexerConfigured, type IndexedMarket } from "@/lib/indexer";
import { readMarkets } from "@/lib/markets";

/** Live market list from the chain, refreshed every few seconds. */
export function useChainMarkets(factory: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "markets", factory],
    queryFn: () => readMarkets(publicClient, factory),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * 24 h figures from the indexer, keyed by lowercase market address. `unavailable` is true when no
 * indexer is configured or it cannot answer, `configured` false when none is; the market list
 * works without it.
 */
export function useIndexedMarkets() {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "markets"],
    queryFn: ({ signal }) => getIndexedMarkets(signal, network),
    enabled: configured,
    refetchInterval: 30_000,
    retry: 1,
    select: (data) =>
      new Map<string, IndexedMarket>(data.markets.map((m) => [m.address.toLowerCase(), m])),
  });
  return {
    byAddress: query.data,
    configured,
    unavailable: !configured || query.isError,
  };
}
