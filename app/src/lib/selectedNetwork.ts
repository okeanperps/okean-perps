/**
 * The network the visitor is looking at, remembered in this browser. A first visit starts on the
 * build's default network. A demo market's page selects its demo network for that page only:
 * it is never remembered, and the remembered choice is back on the next page. No chain code
 * loads here, so every page can use it from the start.
 */
import {
  DEFAULT_NETWORK,
  DEMO_NETWORK_KEYS,
  NETWORK_KEYS,
  NETWORKS,
  type NetworkKey,
} from "./network";

/** Where the choice is kept. */
export const NETWORK_STORAGE_KEY = "okean.network";

const listeners = new Set<() => void>();
/** The choice made on this page while storage is blocked; it lasts until the page closes. */
let unsaved: NetworkKey | null = null;
/** The demo network the current page is for, from its link; null on every other page. */
let pageDemo: NetworkKey | null = null;

function isBuildNetwork(value: string | null): value is NetworkKey {
  return value !== null && (NETWORK_KEYS as readonly string[]).includes(value);
}

function notify() {
  for (const listener of listeners) listener();
}

/**
 * Makes the current page show demo network `key`, or the remembered choice again with null.
 * Ignores anything but one of the build's demo networks.
 */
export function setPageDemoNetwork(key: NetworkKey | null): void {
  const next = key !== null && DEMO_NETWORK_KEYS.includes(key) ? key : null;
  if (next === pageDemo) return;
  pageDemo = next;
  notify();
}

/** The demo network the current page is for, or null. */
export function pageDemoNetworkKey(): NetworkKey | null {
  return pageDemo;
}

/**
 * The selected network's key: the page's demo network if it has one, else the remembered choice.
 * The default on the server, where nothing is stored.
 */
export function selectedNetworkKey(): NetworkKey {
  if (typeof window === "undefined") return DEFAULT_NETWORK;
  if (pageDemo !== null) return pageDemo;
  try {
    const value = localStorage.getItem(NETWORK_STORAGE_KEY);
    if (isBuildNetwork(value)) return value;
  } catch {
    // Storage blocked: the choice made on this page, else the default.
  }
  return unsaved ?? DEFAULT_NETWORK;
}

/** The selected network's settings. */
export function selectedNetwork() {
  return NETWORKS[selectedNetworkKey()];
}

/**
 * Selects `key` and remembers it for the next visit, leaving a demo network the page was on.
 * Ignores a network the switch does not offer.
 */
export function selectNetwork(key: NetworkKey): void {
  if (!isBuildNetwork(key) || key === selectedNetworkKey()) return;
  pageDemo = null;
  try {
    localStorage.setItem(NETWORK_STORAGE_KEY, key);
  } catch {
    // Storage blocked: the choice holds until the page closes.
    unsaved = key;
  }
  notify();
}

function onStorage(event: StorageEvent) {
  // A choice made in another tab applies here too.
  if (event.key !== NETWORK_STORAGE_KEY && event.key !== null) return;
  for (const listener of listeners) listener();
}

export function subscribeNetwork(onChange: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}
