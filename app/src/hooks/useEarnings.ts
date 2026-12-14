"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { getEarnings, getMarketEarnings, indexerConfigured } from "@/lib/indexer";
import { useNetwork } from "./useNetwork";

/** Fee earnings across the selected network's markets, from its own indexer. */
export function useEarnings() {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "earnings"],
    queryFn: ({ signal }) => getEarnings(signal, network),
    enabled: configured,
    retry: 1,
    refetchInterval: 60_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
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
