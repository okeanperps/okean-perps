"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_NETWORK, NETWORKS, type NetworkSettings } from "@/lib/network";
import { selectedNetworkKey, subscribeNetwork } from "@/lib/selectedNetwork";

const defaultKey = () => DEFAULT_NETWORK;

/**
 * The selected network's settings. The page is served for the default network, so hydration
 * starts there and moves to a remembered choice straight after.
 */
export function useNetwork(): NetworkSettings {
  return NETWORKS[useSyncExternalStore(subscribeNetwork, selectedNetworkKey, defaultKey)];
}
