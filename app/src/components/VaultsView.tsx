"use client";

import { useSearchParams } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { VaultDetail } from "./VaultDetail";
import { VaultList } from "./VaultList";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";

/** Every vault, or one market's vault when the link names it with `?market=`. */
export function VaultsView({ factory }: { factory: Address }) {
  const param = useSearchParams().get("market");
  if (param === null) return <VaultList factory={factory} />;
  if (!isAddress(param, { strict: false })) {
    return (
      <div className={styles.page}>
        <h1>Vault</h1>
        <p className={ui.error} role="alert">
          The market address in this link is not valid.
        </p>
      </div>
    );
  }
  return <VaultDetail factory={factory} market={getAddress(param)} />;
}
