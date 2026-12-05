"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { indexerConfigured } from "@/lib/indexer";
import { findOpenAccounts } from "@/lib/windDown";

/**
 * The accounts still holding a position in `market`, named by the indexer and checked on chain.
 * Off until `enabled`; `unavailable` when there is no indexer to ask or it did not answer.
 */
export function useOpenAccounts(market: Address, enabled: boolean) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  const configured = indexerConfigured(network);
  const query = useQuery({
    queryKey: ["chain", network, "openAccounts", market],
    queryFn: ({ signal }) => findOpenAccounts(publicClient, market, signal, network),
    enabled: enabled && configured,
    retry: 1,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  return { ...query, unavailable: !configured || query.isError };
}
