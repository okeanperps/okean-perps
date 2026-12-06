"use client";

import { useMarginSymbolOrNull } from "@/hooks/useMarginToken";
import { MARGIN_FALLBACK } from "@/lib/marginToken";
import type { NetworkKey } from "@/lib/network";

/**
 * The selected network's margin token by its own symbol, as read from the market factory; a plain
 * word for it until then. `capital` starts a sentence with it: a symbol is shown as the token
 * spells it, the plain word gets a capital letter.
 */
export function Stable({ capital = false, network }: { capital?: boolean; network?: NetworkKey }) {
  const symbol = useMarginSymbolOrNull(network);
  if (symbol !== null) return <>{symbol}</>;
  return (
    <>{capital ? MARGIN_FALLBACK[0]!.toUpperCase() + MARGIN_FALLBACK.slice(1) : MARGIN_FALLBACK}</>
  );
}
