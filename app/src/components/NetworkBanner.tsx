"use client";

import { useNetwork } from "@/hooks/useNetwork";
import { useCurrentPageWalletNetwork } from "@/hooks/usePageWalletNetwork";
import { useConnection, useWalletActions } from "@/hooks/useWallet";
import { NETWORKS } from "@/lib/network";
import styles from "./AppShell.module.css";

/**
 * Shown while a connected wallet is on any chain other than the one the page's wallet steps run
 * on: the page's own network where it sets one (the Runes pages' test networks), else the
 * selected network's.
 */
export function NetworkBanner() {
  const connection = useConnection();
  const actions = useWalletActions();
  const network = useNetwork();
  const page = useCurrentPageWalletNetwork();

  const chainId = page ? NETWORKS[page.network].CHAIN_ID : network.CHAIN_ID;
  const name = page ? page.name : network.CHAIN_NAME;
  const purpose = page ? page.purpose : "to trade; prices and markets still show without it";

  if (connection.status !== "connected" || connection.chainId === chainId) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <p>
        Your wallet is on another network. Switch to {name} {purpose}.
      </p>
      <button
        type="button"
        className={styles.primaryButton}
        onClick={() => void (page ? actions.switchTo(chainId) : actions.switchToSelected())}
        disabled={actions.pending}
      >
        {actions.pending ? "Switching…" : `Switch to ${name}`}
      </button>
      {actions.error && (
        <p role="alert" className={styles.walletError}>
          {actions.error}
        </p>
      )}
    </div>
  );
}
