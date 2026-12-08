"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import {
  getCandles,
  getHealth,
  getMarketTrades,
  indexerConfigured,
  type CandleInterval,
} from "@/lib/indexer";
import { readPriceUpdates } from "@/lib/priceLog";

/**
 * A market's candles from the indexer; `unavailable` when there is none or it cannot answer, and
 * `configured` false when the build names no indexer for the network.
 */
export function useCandles(market: Address | undefined, interval: CandleInterval) {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "candles", market, interval],
    queryFn: ({ signal }) => getCandles(market!, interval, signal, network),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 15_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}

/** A market's latest trades from the indexer. */
export function useMarketTrades(market: Address | undefined) {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "trades", market],
    queryFn: ({ signal }) => getMarketTrades(market!, signal, network),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 10_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}

/** The indexer's progress, for showing how fresh its figures are. */
export function useIndexerHealth() {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "health"],
    queryFn: ({ signal }) => getHealth(signal, network),
    enabled: configured,
    retry: 1,
    refetchInterval: 30_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}

/** Accepted price updates from the chain, for the chart while the indexer is down. */
export function usePriceUpdates(adapter: Address | undefined, enabled: boolean) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "priceUpdates", adapter],
    queryFn: () => readPriceUpdates(publicClient, adapter!),
    enabled: enabled && adapter !== undefined,
    retry: 1,
    refetchInterval: 30_000,
  });
}
