"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { readAccountIn } from "@/lib/account";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { readIsBacker, readTierParams, readTradeMarket, type TradeMarket } from "@/lib/trade";
import { checkTrade, liquidationPriceFor } from "@/lib/tx";

/** One market's price, caps, funding and leverage, from the chain. */
export function useTradeMarket(factory: Address, market: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "tradeMarket", factory, market],
    queryFn: () => readTradeMarket(publicClient, factory, market!),
    enabled: market !== undefined,
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
  });
}

/** Both tiers' preset numbers from the factory; they never change. */
export function useTierParams(factory: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "tierParams", factory],
    queryFn: () => readTierParams(publicClient, factory),
    staleTime: Infinity,
  });
}

/** `account`'s position and margin in `market`, and whether it backs the market. */
export function useTradeAccount(
  market: TradeMarket | null | undefined,
  account: Address | undefined,
) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "tradeAccount", market?.info.address, account],
    queryFn: async () => {
      const [held, backer] = await Promise.all([
        readAccountIn(publicClient, account!, market!.info),
        readIsBacker(publicClient, market!, account!),
      ]);
      return { position: held.position, backer };
    },
    enabled: !!market && account !== undefined,
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * The market's own simulation of a trade from `account`: its result, or the margin it asks when
 * the account lacks it (see checkTrade). Off while `enabled` is false.
 */
export function useTradePreview(
  market: Address,
  account: Address | undefined,
  sizeDelta: bigint,
  limit: bigint,
  enabled: boolean,
) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: [
      "chain",
      network,
      "tradePreview",
      market,
      account,
      sizeDelta.toString(),
      limit.toString(),
    ],
    queryFn: () => checkTrade(publicClient, market, account!, sizeDelta, limit),
    enabled: enabled && account !== undefined,
    retry: false,
    refetchInterval: 8_000,
  });
}

/** The market's liquidation price for a position it would hold after a trade. */
export function useLiquidationAfter(
  market: Address,
  after: { size: bigint; entryPrice: bigint; margin: bigint } | null,
) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: [
      "chain",
      network,
      "liquidationAfter",
      market,
      after?.size.toString(),
      after?.entryPrice.toString(),
      after?.margin.toString(),
    ],
    queryFn: () =>
      liquidationPriceFor(publicClient, market, after!.size, after!.entryPrice, after!.margin),
    enabled: after !== null && after.size !== 0n,
    retry: false,
  });
}
