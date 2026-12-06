"use client";

import { useMarginSymbolOrNull } from "@/hooks/useMarginToken";
import { IS_TESTNET, riskNotice } from "@/lib/network";
import ui from "./ui.module.css";

/** The mainnet risk notice's words, naming the selected network's margin token once it is read. */
export function RiskText() {
  return <>{riskNotice(useMarginSymbolOrNull())}</>;
}

/** The mainnet risk notice for pages where money moves; nothing on testnet. */
export function RiskNotice() {
  if (IS_TESTNET) return null;
  return (
    <p className={ui.risk} role="note">
      <RiskText />
    </p>
  );
}
