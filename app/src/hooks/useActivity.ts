"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { getActivity, indexerConfigured } from "@/lib/indexer";
import { useChainMarkets } from "./useMarkets";
import { useNetwork } from "./useNetwork";

export const ACTIVITY_POLL_MS = 15_000;

/**
 * The selected network's latest launches, trades and liquidations from its own indexer, polled
 * while the tab is in view and paused while it is hidden. `unavailable` when the build names no
 * indexer for the network or it cannot answer; `configured` false when it names none.
 */
export function useActivity() {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "activity"],
    queryFn: ({ signal }) => getActivity(signal, network),
    enabled: configured,
    retry: 1,
    refetchInterval: ACTIVITY_POLL_MS,
    refetchIntervalInBackground: false,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}

/**
 * Token symbols by lowercase market and token address, from the market list the page already
 * reads. Missing until it arrives, or for a market launched since.
 */
export function useMarketSymbols(factory: Address) {
  const markets = useChainMarkets(factory);
  const symbols = new Map<string, string>();
  for (const m of markets.data ?? []) {
    if (!m.ok || m.symbol === null) continue;
    symbols.set(m.address.toLowerCase(), m.symbol);
    symbols.set(m.token.toLowerCase(), m.symbol);
  }
  return symbols;
}
