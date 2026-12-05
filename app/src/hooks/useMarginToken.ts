"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  MARGIN_FALLBACK,
  marginTokenOf,
  subscribeMarginTokens,
  type MarginToken,
} from "@/lib/marginToken";
import type { NetworkKey } from "@/lib/network";
import { useNetwork } from "./useNetwork";

const none = () => null;

/** `network`'s margin token (the selected network's by default), once read from its factory. */
export function useMarginToken(network?: NetworkKey): MarginToken | null {
  const selected = useNetwork().KEY;
  const key = network ?? selected;
  const snapshot = useCallback(() => marginTokenOf(key), [key]);
  return useSyncExternalStore(subscribeMarginTokens, snapshot, none);
}

/** The margin token's symbol for copy, or a plain word for it before the read. */
export function useMarginSymbol(network?: NetworkKey): string {
  return useMarginToken(network)?.symbol ?? MARGIN_FALLBACK;
}
