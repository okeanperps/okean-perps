"use client";

import { useSearchParams } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { VaultDetail } from "./VaultDetail";
import { PreviewEmpty } from "./PreviewEmpty";
import { VaultList } from "./VaultList";
import { VaultsHead } from "./VaultsHead";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { DeploymentLabel } from "@/components/NetworkName";

/**
 * Every vault, or one market's vault when the link names it with `?market=`. A preview build has
 * no market to read, so it renders without the link and is complete in the static page.
 */
export function VaultsView({ factory }: { factory: Address | null }) {
  if (factory === null) {
    return (
      <div className={styles.page}>
        <VaultsHead />
        <PreviewEmpty>
          Vaults open when <DeploymentLabel /> goes live. Each market launched then has a vault
          here, with its capital, insurance and share value, and deposits and withdrawals.
        </PreviewEmpty>
      </div>
    );
  }
  return <VaultsFromLink factory={factory} />;
}

/** Shown while the browser reads the link: the page's own heading, so nothing moves after. */
export function VaultsLoading() {
  return (
    <div className={styles.page}>
      <VaultsHead />
      <p className={ui.empty} role="status">
        Loading vaults&hellip;
      </p>
    </div>
  );
}

function VaultsFromLink({ factory }: { factory: Address }) {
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
