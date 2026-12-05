"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { getVaultHistory, indexerConfigured, type VaultInterval } from "@/lib/indexer";
import { readVault, readVaults } from "@/lib/vault";

/** Every market's vault, from the chain. */
export function useVaults(factory: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "vaults", factory],
    queryFn: () => readVaults(publicClient, factory),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

/** One market's vault, with `account`'s shares and request when given, from the chain. */
export function useVault(factory: Address, market: Address | undefined, account?: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "vault", factory, market, account],
    queryFn: () => readVault(publicClient, factory, market!, account),
    enabled: market !== undefined,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

/** Seconds of history each interval covers. */
export const VAULT_RANGES: Record<VaultInterval, { label: string; seconds: number }> = {
  "1h": { label: "7 days", seconds: 7 * 86_400 },
  "1d": { label: "90 days", seconds: 90 * 86_400 },
};

/** A vault's share value and insurance over time, from the indexer. */
export function useVaultHistory(market: Address | undefined, interval: VaultInterval) {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["indexer", network, "vaultHistory", market, interval],
    queryFn: ({ signal }) =>
      getVaultHistory(
        market!,
        interval,
        Math.floor(Date.now() / 1000) - VAULT_RANGES[interval].seconds,
        signal,
        network,
      ),
    enabled: configured && market !== undefined,
    retry: 1,
    refetchInterval: 60_000,
  });
  return { ...query, unavailable: !configured || query.isError };
}
