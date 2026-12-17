"use client";

import type { Connector, GetConnectionReturnType } from "@wagmi/core";
import { useCallback, useState, useSyncExternalStore } from "react";
import { selectedNetwork } from "@/lib/selectedNetwork";
import { loadWallet, type Wallet } from "@/lib/walletLoader";

// Until the wallet code has loaded, and while rendering on the server, there is no wallet.
const DISCONNECTED = {
  address: undefined,
  addresses: undefined,
  chain: undefined,
  chainId: undefined,
  connector: undefined,
  isConnected: false,
  isConnecting: false,
  isDisconnected: true,
  isReconnecting: false,
  status: "disconnected",
} as const satisfies GetConnectionReturnType;
const NO_CONNECTORS: readonly Connector[] = [];

// One store for every hook. It follows the connection and the wallets found from the moment the
// wallet code loads until the page closes; until then there is no wallet.
let wallet: Wallet | null = null;
let attaching: Promise<Wallet> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Loads the wallet code, if it has not loaded yet, and starts following it. */
function ensureWallet(): Promise<Wallet> {
  attaching ??= loadWallet().then(
    (loaded) => {
      wallet = loaded;
      loaded.core.watchConnection(loaded.config, { onChange: notify });
      loaded.core.watchConnectors(loaded.config, { onChange: notify });
      notify();
      return loaded;
    },
    (error: unknown) => {
      // A failed download leaves the page without a wallet; the next attempt tries again.
      attaching = null;
      throw error;
    },
  );
  return attaching;
}

/**
 * Starts loading the wallet code without waiting for it: when the wallet menu opens, and at start
 * for a visitor with a wallet to restore.
 */
export function startWallet(): void {
  ensureWallet().catch(() => undefined);
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

// getConnection builds a new object on every call; React needs the same object back while
// nothing has changed, so the last snapshot is kept and reused.
let cachedConnection: GetConnectionReturnType = DISCONNECTED;

function sameConnection(a: GetConnectionReturnType, b: GetConnectionReturnType): boolean {
  return (
    a.status === b.status &&
    a.address === b.address &&
    a.chainId === b.chainId &&
    a.connector === b.connector &&
    (a.addresses ?? []).join() === (b.addresses ?? []).join()
  );
}

function connectionSnapshot(): GetConnectionReturnType {
  if (wallet === null) return DISCONNECTED;
  const next = wallet.core.getConnection(wallet.config);
  if (!sameConnection(cachedConnection, next)) cachedConnection = next;
  return cachedConnection;
}

let cachedConnectors: readonly Connector[] = NO_CONNECTORS;

function connectorsSnapshot(): readonly Connector[] {
  if (wallet === null) return NO_CONNECTORS;
  const next = wallet.core.getConnectors(wallet.config);
  const same =
    next.length === cachedConnectors.length && next.every((c, i) => c === cachedConnectors[i]);
  if (!same) cachedConnectors = next;
  return cachedConnectors;
}

/** The connected wallet, if any. Disconnected on the server and until the wallet code loads. */
export function useConnection(): GetConnectionReturnType {
  return useSyncExternalStore(subscribe, connectionSnapshot, () => DISCONNECTED);
}

/** Browser wallets found on this page. */
export function useConnectors(): readonly Connector[] {
  return useSyncExternalStore(subscribe, connectorsSnapshot, () => NO_CONNECTORS);
}

type ActionState = { pending: boolean; error: string | null };

export function messageOf(error: unknown): string {
  if (error instanceof Error && error.name === "ProviderNotFoundError") {
    return "No browser wallet found. Install one to trade; markets and prices work without it.";
  }
  if (error && typeof error === "object" && "shortMessage" in error) {
    return String((error as { shortMessage: unknown }).shortMessage);
  }
  return error instanceof Error ? error.message : "The wallet did not respond.";
}

/** Connect, disconnect and switch the wallet to the selected network, with pending and error state. */
export function useWalletActions() {
  const [state, setState] = useState<ActionState>({ pending: false, error: null });

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setState({ pending: true, error: null });
    try {
      await action();
      setState({ pending: false, error: null });
    } catch (error) {
      setState({ pending: false, error: messageOf(error) });
    }
  }, []);

  return {
    ...state,
    /** Runs any wallet step with the same pending and error state. */
    run,
    /** Disconnects without its own pending state, for use inside `run`. */
    disconnectNow: async () => {
      const { config, core } = await ensureWallet();
      await core.disconnect(config);
    },
    connect: (connector: Connector) =>
      run(async () => {
        const { config, core } = await ensureWallet();
        return core.connect(config, { connector, chainId: selectedNetwork().CHAIN_ID });
      }),
    disconnect: () =>
      run(async () => {
        const { config, core } = await ensureWallet();
        return core.disconnect(config);
      }),
    switchToSelected: () =>
      run(async () => {
        const { config, core } = await ensureWallet();
        return core.switchChain(config, { chainId: selectedNetwork().CHAIN_ID });
      }),
    /** Switches the wallet to `chainId`, for a page whose steps run off the selected network. */
    switchTo: (chainId: number) =>
      run(async () => {
        const { config, core } = await ensureWallet();
        return core.switchChain(config, { chainId });
      }),
  };
}
