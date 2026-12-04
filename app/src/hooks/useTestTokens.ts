"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { publicClient } from "@/lib/client";
import { readFaucet, readLauncher } from "@/lib/testTokens";

export function useFaucet(usdc: Address, account: Address | undefined) {
  return useQuery({
    queryKey: ["chain", "faucet", usdc, account],
    queryFn: () => readFaucet(publicClient, usdc, account!),
    enabled: account !== undefined,
    refetchInterval: 15_000,
  });
}

export function useLauncher(launcher: Address, account: Address | undefined) {
  return useQuery({
    queryKey: ["chain", "launcher", launcher, account],
    queryFn: () => readLauncher(publicClient, launcher, account),
    refetchInterval: 15_000,
  });
}
