import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";
import { Suspense } from "react";
import { RiskNotice } from "@/components/RiskNotice";
import { VaultsLoading, VaultsView } from "@/components/VaultsView";
import { PerNetwork } from "@/components/perNetwork";
import { factoryFor } from "@/lib/contracts";

export const metadata: Metadata = pageMetadata(
  "Vaults",
  "Each Okean Perps market's vault: its capital, insurance and share value, with deposits and withdrawals.",
  "/vault/",
);

export default function VaultPage() {
  return (
    <>
      <RiskNotice />
      {/* The market to show comes from the link, which a static page reads in the browser. */}
      <Suspense fallback={<VaultsLoading />}>
        <PerNetwork render={(network) => <VaultsView factory={factoryFor(network.KEY)} />} />
      </Suspense>
    </>
  );
}
