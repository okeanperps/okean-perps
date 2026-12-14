"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { useNetwork } from "./useNetwork";
import { NETWORKS, type NetworkKey } from "@/lib/network";
import { readFaucet, readLauncher, readTestDollar } from "@/lib/testTokens";

export function useFaucet(usdc: Address, account: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "faucet", usdc, account],
    queryFn: () => readFaucet(publicClient, usdc, account!),
    enabled: account !== undefined,
    refetchInterval: 15_000,
  });
}

export function useLauncher(launcher: Address, account: Address | undefined) {
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  return useQuery({
    queryKey: ["chain", network, "launcher", launcher, account],
    queryFn: () => readLauncher(publicClient, launcher, account),
    refetchInterval: 15_000,
  });
}

/** `wallet`'s test dollar on `network`: balance, gas and next claim. */
export function useTestDollar(
  network: NetworkKey,
  token: Address | null | undefined,
  wallet: Address | undefined,
) {
  return useQuery({
    queryKey: ["chain", network, "testDollar", token, wallet],
    queryFn: () => readTestDollar(clientFor(network), token!, wallet!),
    enabled: !!token && wallet !== undefined && NETWORKS[network].IS_TESTNET,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}
