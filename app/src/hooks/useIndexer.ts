"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { publicClient } from "@/lib/client";
import {
  getCandles,
  getHealth,
  getMarketTrades,
  indexerConfigured,
  type CandleInterval,
} from "@/lib/indexer";
import { readPriceUpdates } from "@/lib/priceLog";

/** A market's candles from the indexer; `unavailable` when there is none or it cannot answer. */
export function useCandles(market: Address | undefined, interval: CandleInterval) {
  const configured = indexerConfigured();
  const query = useQuery({
    queryKey: ["indexer", "candles", market, interval],
    queryFn: ({ signal }) => getCandles(market!, interval, signal),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 15_000,
  });
  return { ...query, unavailable: !configured || query.isError };
}

/** A market's latest trades from the indexer. */
export function useMarketTrades(market: Address | undefined) {
  const configured = indexerConfigured();
  const query = useQuery({
    queryKey: ["indexer", "trades", market],
    queryFn: ({ signal }) => getMarketTrades(market!, signal),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 10_000,
  });
  return { ...query, unavailable: !configured || query.isError };
}

/** The indexer's progress, for showing how fresh its figures are. */
export function useIndexerHealth() {
  const configured = indexerConfigured();
  const query = useQuery({
    queryKey: ["indexer", "health"],
    queryFn: ({ signal }) => getHealth(signal),
    enabled: configured,
    retry: 1,
    refetchInterval: 30_000,
  });
  return { ...query, unavailable: !configured || query.isError };
}

/** Accepted price updates from the chain, for the chart while the indexer is down. */
export function usePriceUpdates(adapter: Address | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["chain", "priceUpdates", adapter],
    queryFn: () => readPriceUpdates(publicClient, adapter!),
    enabled: enabled && adapter !== undefined,
    retry: 1,
    refetchInterval: 30_000,
  });
}
