/**
 * Privy: wallets through Privy's login, external wallets and email or social sign-in with an
 * embedded wallet, when the build has a Privy App ID. The App ID is public: it names this site to
 * Privy. A Privy App Secret is for servers only and never belongs in this static site; a value
 * that looks like one fails the build. Without an App ID the site connects browser wallets itself.
 *
 * Nothing here loads Privy's code: it loads only when a visitor connects, or comes back signed in.
 */

/** The App ID, checked; null when the build has none. */
export function parsePrivyAppId(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  if (/secret/i.test(value) || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(
      "NEXT_PUBLIC_PRIVY_APP_ID must be the App ID from the Privy dashboard. Never put the App Secret in this site.",
    );
  }
  return value;
}

// Read by its full name so Next.js inlines it at build time.
export const PRIVY_APP_ID = parsePrivyAppId(process.env.NEXT_PUBLIC_PRIVY_APP_ID);

const SESSION_KEY = "okean.privy";

/** Whether this browser was signed in through Privy when it last left, so the login is restored. */
export function privySessionBefore(): boolean {
  try {
    return localStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberPrivySession(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(SESSION_KEY, "1");
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage blocked: the login is not restored on the next visit.
  }
}

/** What the page needs from Privy once its code has loaded. */
export interface PrivyBridge {
  ready: boolean;
  authenticated: boolean;
  login: () => void;
  logout: () => Promise<void>;
}

const listeners = new Set<() => void>();
let wanted = false;
let bridge: PrivyBridge | null = null;
let loginRequested = false;
let loadFailed = false;
let restoring = false;

function notify() {
  for (const listener of listeners) listener();
}

export function subscribePrivy(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** Starts loading Privy's code (once). */
export function startPrivy(): void {
  if (wanted) return;
  wanted = true;
  notify();
}

/**
 * Brings back an earlier login: the page says it is connecting from the first moment, and loads
 * Privy when `load` is called. Ends once Privy is ready, signed in or not, or fails to load.
 */
export function restoreSession(): boolean {
  if (!privySessionBefore() || bridge?.ready || loadFailed) return false;
  if (!restoring) {
    restoring = true;
    notify();
  }
  return true;
}

/** Opens Privy's login as soon as its code is ready, loading it first if needed. */
export function requestLogin(): void {
  loginRequested = true;
  startPrivy();
  if (bridge?.ready) takeLoginRequest(bridge);
  notify();
}

function takeLoginRequest(b: PrivyBridge) {
  if (!loginRequested || !b.ready) return;
  loginRequested = false;
  // A returning visitor who is already signed in has nothing to log in to.
  if (!b.authenticated) b.login();
}

// Privy hands out new login and logout functions as it renders. The page keeps the latest ones and
// sees a new bridge only when what it shows changes: readiness or sign-in. Passing every new
// function on would re-render the page, and with it Privy, which hands out new functions again.
let latest: PrivyBridge | null = null;
const viaLatest: Pick<PrivyBridge, "login" | "logout"> = {
  login: () => latest?.login(),
  logout: async () => {
    await latest?.logout();
    // Signed out: the next visit starts signed out, whatever Privy reports.
    rememberPrivySession(false);
  },
};

/** Called by the loaded Privy code whenever its state changes. */
export function setPrivyBridge(next: PrivyBridge | null): void {
  latest = next;
  const same =
    next !== null &&
    bridge !== null &&
    next.ready === bridge.ready &&
    next.authenticated === bridge.authenticated;
  if (same || (next === null && bridge === null)) return;
  bridge = next && { ready: next.ready, authenticated: next.authenticated, ...viaLatest };
  if (bridge) {
    if (bridge.ready) {
      rememberPrivySession(bridge.authenticated);
      restoring = false;
    }
    takeLoginRequest(bridge);
  }
  notify();
}

/** Called when Privy's code could not be downloaded; reloading the page tries again. */
export function privyLoadFailed(): void {
  loadFailed = true;
  loginRequested = false;
  restoring = false;
  notify();
}

export interface PrivyState {
  wanted: boolean;
  bridge: PrivyBridge | null;
  loginRequested: boolean;
  loadFailed: boolean;
  /** An earlier login is being brought back. */
  restoring: boolean;
}

let snapshot: PrivyState = { wanted, bridge, loginRequested, loadFailed, restoring };

export function privyState(): PrivyState {
  if (
    snapshot.wanted !== wanted ||
    snapshot.bridge !== bridge ||
    snapshot.loginRequested !== loginRequested ||
    snapshot.loadFailed !== loadFailed ||
    snapshot.restoring !== restoring
  ) {
    snapshot = { wanted, bridge, loginRequested, loadFailed, restoring };
  }
  return snapshot;
}

/** Whether Privy is wanted: all PrivyGate needs, so Privy's own updates never re-render it. */
export function privyWanted(): boolean {
  return wanted;
}

export const NO_PRIVY: PrivyState = {
  wanted: false,
  bridge: null,
  loginRequested: false,
  loadFailed: false,
  restoring: false,
};

/** Forgets everything, for tests. */
export function resetPrivy(): void {
  wanted = false;
  bridge = null;
  latest = null;
  loginRequested = false;
  loadFailed = false;
  restoring = false;
  notify();
}
