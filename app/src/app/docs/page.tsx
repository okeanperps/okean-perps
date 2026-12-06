import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";
import { DocsView } from "@/components/docs/DocsView";
import { PerNetwork } from "@/components/perNetwork";
import { deploymentsByNetwork, factoryFor } from "@/lib/contracts";

export const metadata: Metadata = pageMetadata(
  "Docs",
  "How Okean Perps works: pricing, trading, liquidations, vaults, launching a market, the two tiers, wind-down, networks and contracts, and risks.",
  "/docs/",
);

export default function DocsPage() {
  return (
    <PerNetwork
      render={(network) => (
        <DocsView
          network={network}
          factory={factoryFor(network.KEY)}
          deployments={deploymentsByNetwork}
        />
      )}
    />
  );
}
