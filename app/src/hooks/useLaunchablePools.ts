"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { launchPoolsFor } from "@/lib/launchPoolList";
import { readLaunchablePools } from "@/lib/launchablePools";
import { useNetwork } from "./useNetwork";
import { useTierParams } from "./useTrade";

/**
 * The selected network's stablecoin pools deep enough for the Guarded tier, read live and
 * refreshed every minute. `found` is how many stablecoin pools the build found and `listed` how
 * many of them held enough of the stablecoin to check.
 */
export function useLaunchablePools(factory: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  const list = launchPoolsFor(network);
  const pools = list?.pools ?? [];
  const tiers = useTierParams(factory);
  const guarded = tiers.data?.guarded;
  const query = useQuery({
    queryKey: ["chain", network, "launchablePools", factory],
    queryFn: () => readLaunchablePools(publicClient, factory, pools, guarded!),
    enabled: guarded !== undefined && pools.length > 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  return {
    ...query,
    listed: pools.length,
    found: list?.found ?? 0,
    guarded,
    tiersError: tiers.isError,
  };
}
