"use client";

import type { Address } from "viem";
import { RUNE_NETWORK_KEYS, runeLauncherFor, type Rune, type RuneWrites } from "@/lib/runes";
import type { NetworkKey } from "@/lib/network";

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
 * Each rune network's state. The pages read no RuneLauncher, so nothing comes from the chain:
 * every network reports no launcher, and the pages show their empty states.
 */
export function useRuneNetworks(): RuneNetworkState[] {
  return RUNE_NETWORK_KEYS.map((network) => ({
    network,
    launcher: runeLauncherFor(network),
    runes: null,
    minRaise: null,
    walletMints: null,
    writes: null,
  }));
}
