"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  builtMarginSymbol,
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

/**
 * The margin token's symbol for copy: read live, else as the build read it, so prerendered copy
 * already names it; null before both.
 */
export function useMarginSymbolOrNull(network?: NetworkKey): string | null {
  const selected = useNetwork().KEY;
  return useMarginToken(network)?.symbol ?? builtMarginSymbol(network ?? selected);
}

/** The margin token's symbol for copy, or a plain word for it before it is known. */
export function useMarginSymbol(network?: NetworkKey): string {
  return useMarginSymbolOrNull(network) ?? MARGIN_FALLBACK;
}
