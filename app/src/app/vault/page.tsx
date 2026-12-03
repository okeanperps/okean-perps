import type { Metadata } from "next";
import { Suspense } from "react";
import { VaultsView } from "@/components/VaultsView";
import { deployments } from "@/lib/contracts";

export const metadata: Metadata = {
  title: "Vaults",
  description:
    "Each Okean Perps market's vault: its capital, insurance and share value, with deposits and withdrawals.",
};

export default function VaultPage() {
  return (
    // The market to show comes from the link, which a static page reads in the browser.
    <Suspense fallback={<p role="status">Loading vaults&hellip;</p>}>
      <VaultsView factory={deployments.contracts.MarketFactory} />
    </Suspense>
  );
}
