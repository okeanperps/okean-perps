"use client";

import { useMarginToken } from "@/hooks/useMarginToken";
import { NETWORKS, explorerAddressUrl, type NetworkKey } from "@/lib/network";
import ui from "../ui.module.css";
import styles from "./docs.module.css";

/** `network`'s margin token, as its market factory names it, linked to the explorer. */
export function MarginTokenCell({ network, deployed }: { network: NetworkKey; deployed: boolean }) {
  const token = useMarginToken(network);
  const settings = NETWORKS[network];
  if (!deployed) {
    return <>Named by the market factory once {settings.DEPLOYMENT_LABEL} goes live.</>;
  }
  if (token === null) {
    return <span role="status">Reading it from the market factory&hellip;</span>;
  }
  return (
    <>
      {token.symbol}, {token.decimals} decimals:{" "}
      <a
        href={explorerAddressUrl(settings, token.address)}
        target="_blank"
        rel="noreferrer"
        className={`num ${styles.wrap}`}
      >
        {token.address}
        <span className={ui.visuallyHidden}> (opens the {settings.EXPLORER_NAME})</span>
      </a>
    </>
  );
}
