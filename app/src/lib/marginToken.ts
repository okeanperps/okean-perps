/**
 * Each network's margin token: the dollar stablecoin its market factory names, with the symbol
 * and decimals the token itself reports. Read from the chain once per network (see
 * MarginTokenReader); nothing here types a token's name. No chain code loads here.
 */
import { NETWORKS, type NetworkKey } from "./network";
import { selectedNetworkKey } from "./selectedNetwork";

export interface MarginToken {
  address: `0x${string}`;
  symbol: string;
  decimals: number;
}

/**
 * Decimals every market's arithmetic uses: the market contract refuses any other margin token, so
 * amounts are shown and typed only when the token read from the chain agrees.
 */
export const MARGIN_DECIMALS = 6;

/** How copy names the margin token before its symbol has been read. */
export const MARGIN_FALLBACK = "stablecoin";

const tokens = new Map<NetworkKey, MarginToken>();

/**
 * Each chain's stablecoin symbol as the build read it from the market factory (inlined by
 * next.config.ts, keyed by chain ID), so pages are prerendered with it and copy does not change
 * when the live read lands. Only copy uses it: writes wait for the live read.
 */
const built: Record<string, unknown> = JSON.parse(process.env.OKEAN_MARGIN_SYMBOLS || "{}");

/** `network`'s stablecoin symbol as read when the site was built; null without one. */
export function builtMarginSymbol(network: NetworkKey): string | null {
  const symbol = built[String(NETWORKS[network].CHAIN_ID)];
  return typeof symbol === "string" && symbol.length > 0 ? symbol : null;
}

/** `network`'s margin token symbol for copy: read live, else as read at build; null before both. */
export function marginSymbolOf(network: NetworkKey): string | null {
  return tokens.get(network)?.symbol ?? builtMarginSymbol(network);
}
const listeners = new Set<() => void>();

export function setMarginToken(network: NetworkKey, token: MarginToken): void {
  const known = tokens.get(network);
  if (
    known?.address === token.address &&
    known.symbol === token.symbol &&
    known.decimals === token.decimals
  ) {
    return;
  }
  tokens.set(network, token);
  for (const listener of listeners) listener();
}

/** `network`'s margin token, once read; null before. */
export function marginTokenOf(network: NetworkKey): MarginToken | null {
  return tokens.get(network) ?? null;
}

/** The selected network's margin token, once read. */
export function currentMarginToken(): MarginToken | null {
  return marginTokenOf(selectedNetworkKey());
}

/** The selected network's margin token symbol, or the fallback word before it is read. */
export function currentMarginSymbol(): string {
  return marginSymbolOf(selectedNetworkKey()) ?? MARGIN_FALLBACK;
}

/** Whether `token` uses the decimals the markets' arithmetic assumes. */
export function supportedMarginToken(token: MarginToken): boolean {
  return token.decimals === MARGIN_DECIMALS;
}

export function subscribeMarginTokens(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** Forgets every token read, for tests. */
export function resetMarginTokens(): void {
  tokens.clear();
  for (const listener of listeners) listener();
}
