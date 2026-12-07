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
 * Shown only in a build that serves more than one network. On a demo market's page it also shows
 * that demo network; picking another leaves for the markets list, as the demo market is not there.
 */
export function NetworkSwitch() {
  const network = useNetwork();
  const connection = useConnection();
  const actions = useWalletActions();
  const id = useId();

  if (NETWORK_KEYS.length < 2) return null;
  const keys = network.IS_DEMO ? [...NETWORK_KEYS, network.KEY] : NETWORK_KEYS;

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
          if (network.IS_DEMO) window.history.pushState(null, "", "/markets/");
          selectNetwork(key);
          if (connection.status === "connected" && connection.chainId !== NETWORKS[key].CHAIN_ID) {
            void actions.switchToSelected();
          }
        }}
      >
        {keys.map((key) => (
          <option key={key} value={key}>
            {NETWORKS[key].CHAIN_NAME}
          </option>
        ))}
      </select>
    </div>
  );
}
