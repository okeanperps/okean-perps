/**
 * The network a page sends its wallet steps on when that is not the selected network, as on the
 * Runes pages, which run only on the test networks. The network banner then names and switches to
 * it. Null on every other page.
 */
import type { NetworkKey } from "./network";

export interface PageWalletNetwork {
  network: NetworkKey;
  /** The network's name, as the page shows it. */
  name: string;
  /** What the wallet needs the network for, ending the banner's sentence. */
  purpose: string;
}

let current: PageWalletNetwork | null = null;
const listeners = new Set<() => void>();

/** Sets the current page's wallet network, or clears it with null. */
export function setPageWalletNetwork(next: PageWalletNetwork | null): void {
  if (
    next === current ||
    (next !== null &&
      current !== null &&
      next.network === current.network &&
      next.name === current.name &&
      next.purpose === current.purpose)
  ) {
    return;
  }
  current = next;
  for (const listener of listeners) listener();
}

/** The current page's wallet network, or null. */
export function pageWalletNetwork(): PageWalletNetwork | null {
  return current;
}

export function subscribePageWalletNetwork(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}
