"use client";

import { useConnection, useWalletActions } from "@/hooks/useWallet";
import { elysiumTestnet } from "@/lib/chain";
import styles from "./AppShell.module.css";

/** Shown while a connected wallet is on any chain other than Elysium testnet. */
export function NetworkBanner() {
  const connection = useConnection();
  const actions = useWalletActions();

  if (connection.status !== "connected" || connection.chainId === elysiumTestnet.id) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <p>
        Your wallet is on another network. Switch to {elysiumTestnet.name} to trade; prices and
        markets still show without it.
      </p>
      <button
        type="button"
        className={styles.primaryButton}
        onClick={() => void actions.switchToElysium()}
        disabled={actions.pending}
      >
        {actions.pending ? "Switching…" : `Switch to ${elysiumTestnet.name}`}
      </button>
      {actions.error && (
        <p role="alert" className={styles.walletError}>
          {actions.error}
        </p>
      )}
    </div>
  );
}
