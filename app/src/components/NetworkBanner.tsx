"use client";

import { useNetwork } from "@/hooks/useNetwork";
import { useConnection, useWalletActions } from "@/hooks/useWallet";
import styles from "./AppShell.module.css";

/** Shown while a connected wallet is on any chain other than the selected network's. */
export function NetworkBanner() {
  const connection = useConnection();
  const actions = useWalletActions();
  const network = useNetwork();

  if (connection.status !== "connected" || connection.chainId === network.CHAIN_ID) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <p>
        Your wallet is on another network. Switch to {network.CHAIN_NAME} to trade; prices and
        markets still show without it.
      </p>
      <button
        type="button"
        className={styles.primaryButton}
        onClick={() => void actions.switchToSelected()}
        disabled={actions.pending}
      >
        {actions.pending ? "Switching…" : `Switch to ${network.CHAIN_NAME}`}
      </button>
      {actions.error && (
        <p role="alert" className={styles.walletError}>
          {actions.error}
        </p>
      )}
    </div>
  );
}
