"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { testTokenLauncherAbi } from "@/generated/abis";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import type { Tier } from "@/lib/indexer";
import { findPools, readTierReadiness, readToken, registeredToken } from "@/lib/launch";
import type { TierParams } from "@/lib/trade";

/** The token's details and its USDC pools on the accepted DEX factory. */
export function useTokenPools(factory: Address, token: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "tokenPools", factory, token],
    queryFn: async () => {
      const [info, pools] = await Promise.all([
        readToken(publicClient, token!),
        findPools(publicClient, factory, token!),
      ]);
      return { info, pools };
    },
    enabled: token !== undefined,
    refetchInterval: 15_000,
  });
}

/** The token a registered pool pairs with USDC, for links that name only the pool. */
export function useRegisteredToken(factory: Address, pool: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "registeredToken", factory, pool],
    queryFn: () => registeredToken(publicClient, factory, pool!),
    enabled: pool !== undefined,
  });
}

/** Whether each tier could launch on `pool` now, from the factory's preview. */
export function useTierReadiness(
  factory: Address,
  pool: Address,
  registeredAt: bigint | null,
  params: Record<Tier, TierParams> | undefined,
) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "tierReadiness", factory, pool, registeredAt?.toString()],
    queryFn: () => readTierReadiness(publicClient, factory, pool, registeredAt!, params!),
    enabled: registeredAt !== null && params !== undefined,
    refetchInterval: 30_000,
  });
}

/** Price readings the test-token launcher asks a new pool to keep. */
export function useLauncherCardinality(launcher: Address | null) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "launcherCardinality", launcher],
    queryFn: () =>
      publicClient.readContract({
        address: launcher!,
        abi: testTokenLauncherAbi,
        functionName: "CARDINALITY_NEXT",
      }),
    enabled: launcher !== null,
    staleTime: Infinity,
  });
}
