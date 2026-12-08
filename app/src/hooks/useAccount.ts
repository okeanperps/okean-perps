"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { marketFactoryAbi, testUsdcAbi } from "@/generated/abis";
import { readAccount } from "@/lib/account";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { getAccountHistory, indexerConfigured } from "@/lib/indexer";

/** Positions, margin and vault shares of `account` in every market, from the chain. */
export function useAccountState(factory: Address, account: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "account", factory, account],
    queryFn: () => readAccount(publicClient, factory, account!),
    enabled: account !== undefined,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

/** The USDC token the factory's markets use: the factory reports it, so it is never typed in. */
export function useUsdcAddress(factory: Address) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "usdc", factory],
    queryFn: () =>
      publicClient.readContract({ address: factory, abi: marketFactoryAbi, functionName: "usdc" }),
    staleTime: Infinity,
  });
}

/** `owner`'s USDC balance and what `spender` may take from it. */
export function useUsdcFunds(
  usdc: Address | undefined,
  owner: Address | undefined,
  spender: Address,
) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "usdcFunds", usdc, owner, spender],
    queryFn: async () => {
      const [balance, allowance] = await Promise.all([
        publicClient.readContract({
          address: usdc!,
          abi: testUsdcAbi,
          functionName: "balanceOf",
          args: [owner!],
        }),
        publicClient.readContract({
          address: usdc!,
          abi: testUsdcAbi,
          functionName: "allowance",
          args: [owner!, spender],
        }),
      ]);
      return { balance, allowance };
    },
    enabled: usdc !== undefined && owner !== undefined,
    refetchInterval: 10_000,
  });
}

/** `account`'s history from the indexer, newest first, one page at a time. */
export function useAccountHistory(account: Address | undefined) {
  const network = useNetwork().KEY;
  const configured = indexerConfigured(network);
  const query = useInfiniteQuery({
    queryKey: ["indexer", network, "history", account],
    queryFn: ({ pageParam, signal }) => getAccountHistory(account!, pageParam, signal, network),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: configured && account !== undefined,
    retry: 1,
    refetchInterval: 30_000,
  });
  return { ...query, configured, unavailable: !configured || query.isError };
}
