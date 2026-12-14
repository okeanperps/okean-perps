"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { getEarnings, getMarketEarnings, indexerConfigured, type Earnings } from "@/lib/indexer";
import type { NetworkKey } from "@/lib/network";
import { readTokenSymbols } from "@/lib/tokenSymbols";
import { useNetwork } from "./useNetwork";

export interface NetworkEarnings {
  network: NetworkKey;
  data: Earnings | undefined;
  isPending: boolean;
  isError: boolean;
}

/** Fee earnings across the markets of each of `networks`, each from its own indexer. */
export function useEarnings(networks: readonly NetworkKey[]): NetworkEarnings[] {
  const results = useQueries({
    queries: networks.map((network) => ({
      queryKey: ["indexer", network, "earnings"],
      queryFn: ({ signal }: { signal: AbortSignal }) => getEarnings(signal, network),
      retry: 1,
      refetchInterval: 60_000,
    })),
  });
  return networks.map((network, i) => ({
    network,
    data: results[i]?.data,
    isPending: results[i]?.isPending ?? true,
    isError: (results[i]?.isError ?? false) && results[i]?.data === undefined,
  }));
}

/** One market's fee earnings, from the selected network's indexer. */
export function useMarketEarnings(market: Address | undefined) {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "earnings", market],
    queryFn: ({ signal }) => getMarketEarnings(market!, signal, network),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 60_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}

/**
 * Token symbols for the markets on an earnings list, by lowercase token address. Read once per
 * set of tokens: a token's symbol does not change.
 */
export function useTokenSymbols(network: NetworkKey, tokens: readonly Address[]) {
  const sorted = [...new Set(tokens.map((t) => t.toLowerCase() as Address))].sort();
  const query = useQuery({
    queryKey: ["chain", network, "tokenSymbols", sorted.join(",")],
    queryFn: () => readTokenSymbols(network, sorted),
    enabled: sorted.length > 0,
    staleTime: Infinity,
    retry: 1,
  });
  return query.data ?? new Map<string, string>();
}
