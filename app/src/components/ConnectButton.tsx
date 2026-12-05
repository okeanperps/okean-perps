"use client";

import type { Connector } from "@wagmi/core";
import { useEffect, useId, useRef, useState } from "react";
import { startWallet, useConnection, useConnectors, useWalletActions } from "@/hooks/useWallet";
import { shortAddress } from "@/lib/format";
import styles from "./AppShell.module.css";

/** Wallets announced through the discovery event; the generic one only when none announced. */
function walletChoices(connectors: readonly Connector[]): Connector[] {
  const announced = connectors.filter((c) => c.id !== "injected");
  return announced.length > 0 ? announced : connectors.filter((c) => c.id === "injected");
}

function walletLabel(connector: Connector): string {
  return connector.id === "injected" ? "Browser wallet" : connector.name;
}

export function ConnectButton() {
  const connection = useConnection();
  const connectors = useConnectors();
  const actions = useWalletActions();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const connected = connection.status === "connected" && connection.address;
  const busy =
    actions.pending || connection.status === "connecting" || connection.status === "reconnecting";
  const choices = walletChoices(connectors);

  return (
    <div className={styles.menuRoot} ref={rootRef}>
      <button
        type="button"
        className={connected ? styles.walletButton : styles.primaryButton}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          // The wallets on offer are known once the wallet code has loaded.
          startWallet();
          setOpen((v) => !v);
        }}
        disabled={busy}
      >
        {connected ? (
          <span className={styles.mono}>{shortAddress(connection.address)}</span>
        ) : busy ? (
          "Connecting…"
        ) : (
          "Connect wallet"
        )}
      </button>

      {open && (
        <div id={menuId} className={styles.menu}>
          {connected ? (
            <>
              <p className={styles.menuNote}>Connected with {walletLabel(connection.connector)}</p>
              <button
                type="button"
                className={styles.menuItem}
                onClick={() => {
                  setOpen(false);
                  void actions.disconnect();
                }}
              >
                Disconnect
              </button>
            </>
          ) : (
            <>
              <p className={styles.menuNote}>Choose a wallet</p>
              {choices.length === 0 && (
                <p className={styles.menuNote} role="status">
                  Finding wallets&hellip;
                </p>
              )}
              {choices.map((connector) => (
                <button
                  key={connector.uid}
                  type="button"
                  className={styles.menuItem}
                  onClick={() => {
                    setOpen(false);
                    void actions.connect(connector);
                  }}
                >
                  {connector.icon && (
                    // Wallet icons are data URIs the wallet itself announces.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={connector.icon} alt="" width={20} height={20} />
                  )}
                  {walletLabel(connector)}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {actions.error && (
        <p role="alert" className={styles.walletError}>
          {actions.error}
        </p>
      )}
    </div>
  );
}
