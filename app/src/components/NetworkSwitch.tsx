"use client";

import { useId } from "react";
import { useNetwork } from "@/hooks/useNetwork";
import { useConnection, useWalletActions } from "@/hooks/useWallet";
import { NETWORKS, NETWORK_KEYS, type NetworkKey } from "@/lib/network";
import { selectNetwork } from "@/lib/selectedNetwork";
import ui from "./ui.module.css";
import styles from "./AppShell.module.css";

/**
 * Picks the network every page shows, remembered for the next visit. A connected wallet is asked
 * to switch with it; if it declines, the banner below the header offers the switch again.
 * Shown only in a build that serves more than one network.
 */
export function NetworkSwitch() {
  const network = useNetwork();
  const connection = useConnection();
  const actions = useWalletActions();
  const id = useId();

  if (NETWORK_KEYS.length < 2) return null;

  return (
    <div className={styles.networkSwitch}>
      <label htmlFor={id} className={ui.visuallyHidden}>
        Network
      </label>
      <select
        id={id}
        className={styles.networkSelect}
        value={network.KEY}
        onChange={(event) => {
          const key = event.target.value as NetworkKey;
          selectNetwork(key);
          if (connection.status === "connected" && connection.chainId !== NETWORKS[key].CHAIN_ID) {
            void actions.switchToSelected();
          }
        }}
      >
        {NETWORK_KEYS.map((key) => (
          <option key={key} value={key}>
            {NETWORKS[key].CHAIN_NAME}
          </option>
        ))}
      </select>
    </div>
  );
}
