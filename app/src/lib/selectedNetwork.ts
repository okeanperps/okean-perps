/**
 * The network the visitor is looking at, remembered in this browser. A first visit starts on the
 * build's default network. No chain code loads here, so every page can use it from the start.
 */
import { DEFAULT_NETWORK, NETWORK_KEYS, NETWORKS, type NetworkKey } from "./network";

/** Where the choice is kept. */
export const NETWORK_STORAGE_KEY = "okean.network";

const listeners = new Set<() => void>();
/** The choice made on this page while storage is blocked; it lasts until the page closes. */
let unsaved: NetworkKey | null = null;

function isBuildNetwork(value: string | null): value is NetworkKey {
  return value !== null && (NETWORK_KEYS as readonly string[]).includes(value);
}

/** The selected network's key. The default on the server, where nothing is stored. */
export function selectedNetworkKey(): NetworkKey {
  if (typeof window === "undefined") return DEFAULT_NETWORK;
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

/** Selects `key` and remembers it for the next visit. Ignores a network the build does not serve. */
export function selectNetwork(key: NetworkKey): void {
  if (!isBuildNetwork(key) || key === selectedNetworkKey()) return;
  try {
    localStorage.setItem(NETWORK_STORAGE_KEY, key);
  } catch {
    // Storage blocked: the choice holds until the page closes.
    unsaved = key;
  }
  for (const listener of listeners) listener();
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
