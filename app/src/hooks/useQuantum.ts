"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { erc20Abi, type Address } from "viem";
import { clientFor } from "@/lib/client";
import { deploymentsByNetwork } from "@/lib/contracts";
import {
  askedSettings,
  quantumStoreVersion,
  readLastUse,
  readMarketAllowed,
  readPendingMessage,
  readQuantumAccount,
  rememberedAccount,
  settingsDifferences,
  subscribeQuantumStore,
  subscribeTradingThrough,
  tradingThrough,
  type AskedSettings,
  type QuantumAccountState,
} from "@/lib/quantumAccount";
import { useNetwork } from "./useNetwork";

const none = () => null;

/** The quantum account the page's market writes go through, or null for the wallet. */
export function useTradingThrough(): Address | null {
  return useSyncExternalStore(subscribeTradingThrough, tradingThrough, none);
}

/** The account this browser remembers for `wallet` on the selected network, or null. */
export function useRememberedAccount(wallet: Address | undefined): Address | null {
  const { CHAIN_ID } = useNetwork();
  return useSyncExternalStore(
    subscribeQuantumStore,
    () => (wallet ? rememberedAccount(CHAIN_ID, wallet) : null),
    none,
  );
}

/** The everyday key and daily limit `account` was asked to be made with, if this browser knows. */
export function useAskedSettings(account: Address | null): AskedSettings | null {
  const { CHAIN_ID } = useNetwork();
  // A string snapshot, so the same settings compare equal between renders.
  const text = useSyncExternalStore(
    subscribeQuantumStore,
    () => {
      const asked = account ? askedSettings(CHAIN_ID, account) : null;
      return asked ? `${asked.everydayKey}:${asked.dailyCap}` : "";
    },
    () => "",
  );
  if (text === "") return null;
  const [everydayKey, dailyCap] = text.split(":") as [Address, string];
  return { everydayKey, dailyCap: BigInt(dailyCap) };
}

/** `account`'s keys and limits on the selected network; null data when nothing is deployed there. */
export function useQuantumAccountState(account: Address | null) {
  const network = useNetwork().KEY;
  return useQuery({
    queryKey: ["chain", network, "quantum", account],
    queryFn: () => readQuantumAccount(clientFor(network), account!),
    enabled: account !== null,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * The quantum account `wallet` can trade through on the selected network: the remembered one,
 * once the chain confirms it exists with `wallet` as its everyday key and the daily limit it was
 * asked to be made with. An account someone else created first with other settings is set as
 * asked, with the master secret, before any market is allowed on it.
 */
export function useWalletQuantumAccount(wallet: Address | undefined): Address | null {
  const remembered = useRememberedAccount(wallet);
  const state = useQuantumAccountState(remembered);
  const asked = useAskedSettings(remembered);
  const ok =
    remembered !== null &&
    wallet !== undefined &&
    state.data != null &&
    state.data.everydayKey.toLowerCase() === wallet.toLowerCase() &&
    settingsDifferences(asked, state.data, wallet).length === 0;
  return ok ? remembered : null;
}

/**
 * The signed message waiting for the account's live key, if any, from this browser's pending
 * store. Read again whenever the account's key moves on or the store changes.
 */
export function usePendingMessage(account: Address, state: QuantumAccountState | undefined) {
  const network = useNetwork();
  const version = useSyncExternalStore(subscribeQuantumStore, quantumStoreVersion, () => 0);
  return useQuery({
    queryKey: [
      "chain",
      network.KEY,
      "quantumPending",
      account,
      state?.root,
      state?.nextLeaf,
      version,
    ],
    queryFn: () => readPendingMessage(network.CHAIN_ID, account, state!),
    enabled: state !== undefined,
  });
}

/** Whether quantum account `account` lets its everyday key trade `market`. */
export function useMarketAllowed(account: Address | null, market: Address) {
  const network = useNetwork().KEY;
  return useQuery({
    queryKey: ["chain", network, "quantumAllowed", account, market],
    queryFn: () => readMarketAllowed(clientFor(network), account!, market),
    enabled: account !== null,
  });
}

/** `owner`'s balance of `token` on the selected network. */
export function useTokenBalance(token: Address | undefined, owner: Address | undefined) {
  const network = useNetwork().KEY;
  return useQuery({
    queryKey: ["chain", network, "balance", token, owner],
    queryFn: () =>
      clientFor(network).readContract({
        address: token!,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [owner!],
      }),
    enabled: token !== undefined && owner !== undefined,
    refetchInterval: 10_000,
  });
}

/** The account's last used one-time key and when it was used, from its `Executed` log. */
export function useLastUse(account: Address, nextLeaf: number) {
  const network = useNetwork().KEY;
  const fromBlock = BigInt(deploymentsByNetwork[network]?.deployBlock ?? 0);
  return useQuery({
    queryKey: ["chain", network, "quantumLastUse", account, nextLeaf],
    queryFn: () => readLastUse(clientFor(network), account, nextLeaf, fromBlock),
    staleTime: Infinity,
  });
}
