"use client";

import { useQueries } from "@tanstack/react-query";
import { useEffect } from "react";
import { clientFor } from "@/lib/client";
import { deploymentsByNetwork } from "@/lib/contracts";
import { readDemoPools, type DemoPool } from "@/lib/demoMarkets";
import { setMarginToken } from "@/lib/marginToken";
import { readMarginToken } from "@/lib/marginTokenRead";
import { readMarkets, type MarketRow } from "@/lib/markets";
import { DEMO_NETWORK_KEYS, type NetworkKey } from "@/lib/network";

export interface DemoNetworkState {
  network: NetworkKey;
  /** The network's markets, newest first, once read. */
  markets: MarketRow[] | undefined;
  /** Its seeded pools that have no market yet, once read. */
  pools: DemoPool[] | undefined;
  isPending: boolean;
  isError: boolean;
}

/** The deployed demo networks, each with its market factory and test-token launcher. */
const deployed = DEMO_NETWORK_KEYS.flatMap((network) => {
  const contracts = deploymentsByNetwork[network]?.contracts;
  return contracts?.TestTokenLauncher
    ? [{ network, factory: contracts.MarketFactory, launcher: contracts.TestTokenLauncher }]
    : [];
});

/**
 * Each demo network's markets and seeded pools, read from the chain like the other networks'
 * markets and refreshed every few seconds. Each network's margin token is read once and shared
 * with the rest of the page.
 */
export function useDemoMarkets(): DemoNetworkState[] {
  const results = useQueries({
    queries: deployed.flatMap(({ network, factory, launcher }) => [
      {
        queryKey: ["chain", network, "markets", factory],
        queryFn: () => readMarkets(clientFor(network), factory),
        refetchInterval: 15_000,
        refetchIntervalInBackground: false,
      },
      {
        queryKey: ["chain", network, "demoPools", launcher],
        queryFn: () => readDemoPools(clientFor(network), launcher, factory),
        refetchInterval: 30_000,
        refetchIntervalInBackground: false,
      },
      {
        queryKey: ["chain", network, "marginToken", factory],
        queryFn: () => readMarginToken(clientFor(network), factory),
        staleTime: Infinity,
      },
    ]),
  });

  useEffect(() => {
    deployed.forEach(({ network }, i) => {
      const token = results[i * 3 + 2]?.data;
      if (token && typeof token === "object" && "decimals" in token) setMarginToken(network, token);
    });
  });

  return deployed.map(({ network }, i) => {
    const markets = results[i * 3]!;
    const pools = results[i * 3 + 1]!;
    return {
      network,
      markets: markets.data as MarketRow[] | undefined,
      pools: pools.data as DemoPool[] | undefined,
      isPending: markets.isPending || pools.isPending,
      isError: markets.isError || pools.isError,
    };
  });
}
