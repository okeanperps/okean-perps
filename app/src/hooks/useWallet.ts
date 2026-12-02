"use client";

import {
  connect,
  disconnect,
  getConnection,
  getConnectors,
  switchChain,
  watchConnection,
  watchConnectors,
  type Connector,
  type GetConnectionReturnType,
} from "@wagmi/core";
import { useCallback, useState, useSyncExternalStore } from "react";
import { elysiumTestnet } from "@/lib/chain";
import { wagmiConfig } from "@/lib/wallet";

const serverConnection = getConnection(wagmiConfig);
const serverConnectors: readonly Connector[] = [];

function subscribeConnection(onChange: () => void) {
  return watchConnection(wagmiConfig, { onChange });
}

function subscribeConnectors(onChange: () => void) {
  return watchConnectors(wagmiConfig, { onChange });
}

// getConnection builds a new object on every call; React needs the same object back while
// nothing has changed, so the last snapshot is kept and reused.
let cachedConnection: GetConnectionReturnType = serverConnection;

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
  const next = getConnection(wagmiConfig);
  if (!sameConnection(cachedConnection, next)) cachedConnection = next;
  return cachedConnection;
}

let cachedConnectors: readonly Connector[] = serverConnectors;

function connectorsSnapshot(): readonly Connector[] {
  const next = getConnectors(wagmiConfig);
  const same =
    next.length === cachedConnectors.length && next.every((c, i) => c === cachedConnectors[i]);
  if (!same) cachedConnectors = next;
  return cachedConnectors;
}

/** The connected wallet, if any. Disconnected while rendering on the server. */
export function useConnection(): GetConnectionReturnType {
  return useSyncExternalStore(subscribeConnection, connectionSnapshot, () => serverConnection);
}

/** Browser wallets found on this page. */
export function useConnectors(): readonly Connector[] {
  return useSyncExternalStore(subscribeConnectors, connectorsSnapshot, () => serverConnectors);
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

/** Connect, disconnect and switch to Elysium testnet, with pending and error state. */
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
    connect: (connector: Connector) =>
      run(() => connect(wagmiConfig, { connector, chainId: elysiumTestnet.id })),
    disconnect: () => run(() => disconnect(wagmiConfig)),
    switchToElysium: () => run(() => switchChain(wagmiConfig, { chainId: elysiumTestnet.id })),
  };
}
