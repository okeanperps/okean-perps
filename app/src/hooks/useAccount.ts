"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { marketFactoryAbi, testUsdcAbi } from "@/generated/abis";
import { readAccount } from "@/lib/account";
import { publicClient } from "@/lib/client";
import { getAccountHistory, indexerConfigured } from "@/lib/indexer";

/** Positions, margin and vault shares of `account` in every market, from the chain. */
export function useAccountState(factory: Address, account: Address | undefined) {
  return useQuery({
    queryKey: ["chain", "account", factory, account],
    queryFn: () => readAccount(publicClient, factory, account!),
    enabled: account !== undefined,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

/** The USDC token the factory's markets use: the factory reports it, so it is never typed in. */
export function useUsdcAddress(factory: Address) {
  return useQuery({
    queryKey: ["chain", "usdc", factory],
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
  return useQuery({
    queryKey: ["chain", "usdcFunds", usdc, owner, spender],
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
  const configured = indexerConfigured();
  const query = useInfiniteQuery({
    queryKey: ["indexer", "history", account],
    queryFn: ({ pageParam, signal }) => getAccountHistory(account!, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: configured && account !== undefined,
    retry: 1,
    refetchInterval: 30_000,
  });
  return { ...query, unavailable: !configured || query.isError };
}
