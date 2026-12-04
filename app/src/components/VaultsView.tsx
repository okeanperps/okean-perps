"use client";

import { useSearchParams } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { VaultDetail } from "./VaultDetail";
import { PreviewEmpty } from "./PreviewEmpty";
import { VaultList } from "./VaultList";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { DEPLOYMENT_LABEL } from "@/lib/network";

/** Every vault, or one market's vault when the link names it with `?market=`. */
export function VaultsView({ factory }: { factory: Address | null }) {
  const param = useSearchParams().get("market");
  if (factory === null) {
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <h1>Vaults</h1>
          <p className={styles.lede}>
            Each market has its own vault. Its creator&rsquo;s stake and its liquidity providers
            take the other side of traders&rsquo; positions, and earn part of every trading fee.
          </p>
        </header>
        <PreviewEmpty>
          Vaults open when {DEPLOYMENT_LABEL} goes live. Each market launched then has a vault here,
          with its capital, insurance and share value, and deposits and withdrawals.
        </PreviewEmpty>
      </div>
    );
  }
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
