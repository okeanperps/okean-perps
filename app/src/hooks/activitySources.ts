"use client";

// Kept apart from the feed's own code, so the pages that place the feed load only this.
import { indexerConfigured } from "@/lib/indexer";
import { DEMO_NETWORK_KEYS, NETWORKS, type NetworkKey } from "@/lib/network";
import { useNetwork } from "./useNetwork";

/** Where the feed reads from, and whether those are the demo networks. */
export interface ActivitySources {
  networks: NetworkKey[];
  /** True when every source is a demo network: test tokens, labelled as such. */
  demo: boolean;
}

/**
 * The networks whose activity the feed shows for `selected`: its own indexer when the build names
 * one; otherwise every demo network that has one. None when no network has an indexer.
 */
export function activitySources(selected: NetworkKey): ActivitySources {
  const networks = indexerConfigured(selected)
    ? [selected]
    : DEMO_NETWORK_KEYS.filter((key) => indexerConfigured(key));
  return {
    networks,
    demo: networks.length > 0 && networks.every((key) => NETWORKS[key].IS_DEMO),
  };
}

/** The selected network's feed sources. */
export function useActivitySources(): ActivitySources {
  return activitySources(useNetwork().KEY);
}
