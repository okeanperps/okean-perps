"use client";

import { useMarginSymbolOrNull } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import { riskNotice, vaultRiskNotice } from "@/lib/network";
import ui from "./ui.module.css";

/** The mainnet risk notice's words, naming the selected network's margin token once it is read. */
export function RiskText() {
  return <>{riskNotice(useMarginSymbolOrNull())}</>;
}

/**
 * The risk notice beside a form that takes the visitor's money: opening a position, or depositing
 * into a vault. Only on a real network; the testnet build and the demo markets use test tokens of
 * no value, and say so.
 */
export function FormRiskNotice({ form }: { form: "trade" | "vault" }) {
  const network = useNetwork();
  const symbol = useMarginSymbolOrNull();
  if (network.IS_TESTNET || network.IS_DEMO) return null;
  return (
    <p className={ui.risk} role="note">
      {form === "trade" ? riskNotice(symbol) : vaultRiskNotice(symbol)}
    </p>
  );
}
