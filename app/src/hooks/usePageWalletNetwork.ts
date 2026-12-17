"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { NetworkKey } from "@/lib/network";
import {
  pageWalletNetwork,
  setPageWalletNetwork,
  subscribePageWalletNetwork,
  type PageWalletNetwork,
} from "@/lib/pageWalletNetwork";

/**
 * Makes `network` the network this page's wallet steps run on while the calling component is
 * shown, named `name` in the network banner, which ends with `purpose`.
 */
export function usePageWalletNetwork(network: NetworkKey, name: string, purpose: string): void {
  useEffect(() => {
    setPageWalletNetwork({ network, name, purpose });
    return () => setPageWalletNetwork(null);
  }, [network, name, purpose]);
}

/** The current page's wallet network, or null when its wallet steps run on the selected one. */
export function useCurrentPageWalletNetwork(): PageWalletNetwork | null {
  return useSyncExternalStore(subscribePageWalletNetwork, pageWalletNetwork, () => null);
}
