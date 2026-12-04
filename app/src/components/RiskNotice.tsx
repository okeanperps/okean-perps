import { IS_TESTNET, RISK_NOTICE } from "@/lib/network";
import ui from "./ui.module.css";

/** The mainnet risk notice for pages where money moves; nothing on testnet. */
export function RiskNotice() {
  if (IS_TESTNET) return null;
  return (
    <p className={ui.risk} role="note">
      {RISK_NOTICE}
    </p>
  );
}
