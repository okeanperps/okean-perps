"use client";

import { useQueries } from "@tanstack/react-query";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { deploymentsByNetwork } from "@/lib/contracts";
import { testDollarOf } from "@/lib/deployments";
import { getRunes, indexerConfigured } from "@/lib/indexer";
import type { NetworkKey } from "@/lib/network";
import {
  readMinRaise,
  readRunesFromChain,
  readWalletMints,
  runeFromIndexed,
  runeWrites,
} from "@/lib/runeRead";
import { RUNE_NETWORK_KEYS, runeLauncherFor, type Rune, type RuneWrites } from "@/lib/runes";
import { useConnection } from "./useWallet";

/** How often the Runes pages read the runes again while in view. */
export const RUNES_POLL_MS = 15_000;

/** What the Runes pages know about one network's runes. */
export interface RuneNetworkState {
  network: NetworkKey;
  /** The network's RuneLauncher, or null while it has none. */
  launcher: Address | null;
  /** Every rune etched there, newest first; null until read. */
  runes: Rune[] | null;
  /** The smallest raise the launcher takes, in margin-token units; null until read. */
  minRaise: bigint | null;
  /** Mints the connected wallet has made of each rune, by id; null until read. */
  walletMints: ReadonlyMap<bigint, bigint> | null;
  /** The transactions behind the buttons; null when there are none to send. */
  writes: RuneWrites | null;
}

/**
 * `network`'s runes, newest first: from its indexer, or from the launcher itself when the network
 * has no indexer or it does not answer.
 */
export async function readNetworkRunes(
  network: NetworkKey,
  launcher: Address,
  signal: AbortSignal,
): Promise<Rune[]> {
  if (indexerConfigured(network)) {
    try {
      const page = await getRunes(signal, network);
      return page.runes.map(runeFromIndexed);
    } catch {
      // The chain answers instead.
    }
  }
  return readRunesFromChain(clientFor(network), launcher);
}

/**
 * Each rune network's state: its runes, the smallest raise its launcher takes, and the writes from
 * the connected wallet. A network with no launcher yet reads nothing, and the pages show their
 * empty states. `walletRune` is the rune whose page is open: the wallet's mints are read for it.
 */
export function useRuneNetworks(walletRune: bigint | null = null): RuneNetworkState[] {
  const account = useConnection().address as Address | undefined;
  const launchers = RUNE_NETWORK_KEYS.map((network) => ({
    network,
    launcher: runeLauncherFor(network),
  }));

  const runes = useQueries({
    queries: launchers.map(({ network, launcher }) => ({
      queryKey: ["runes", network, launcher],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readNetworkRunes(network, launcher!, signal),
      enabled: launcher !== null,
      refetchInterval: RUNES_POLL_MS,
      refetchIntervalInBackground: false,
    })),
  });
  const minRaise = useQueries({
    queries: launchers.map(({ network, launcher }) => {
      const factory = deploymentsByNetwork[network]?.contracts.MarketFactory;
      return {
        queryKey: ["chain", network, "runeMinRaise", launcher],
        queryFn: () => readMinRaise(clientFor(network), launcher!, factory!),
        enabled: launcher !== null && factory !== undefined,
        staleTime: 10 * 60_000,
      };
    }),
  });
  const walletMints = useQueries({
    queries: launchers.map(({ network, launcher }) => ({
      queryKey: ["chain", network, "runeMints", launcher, walletRune?.toString(), account],
      queryFn: async () =>
        new Map([
          [
            walletRune!,
            await readWalletMints(clientFor(network), launcher!, walletRune!, account!),
          ],
        ]),
      enabled: launcher !== null && walletRune !== null && account !== undefined,
      refetchInterval: RUNES_POLL_MS,
      refetchIntervalInBackground: false,
    })),
  });

  return launchers.map(({ network, launcher }, i) => {
    const deployments = deploymentsByNetwork[network];
    const testDollar = deployments ? testDollarOf(deployments) : null;
    return {
      network,
      launcher,
      runes: runes[i]?.data ?? null,
      minRaise: minRaise[i]?.data ?? null,
      walletMints: walletMints[i]?.data ?? null,
      writes:
        launcher !== null && testDollar !== null
          ? runeWrites(network, clientFor(network), launcher, testDollar, account)
          : null,
    };
  });
}
