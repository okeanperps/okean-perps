import type { Metadata } from "next";
import { DocsView } from "@/components/docs/DocsView";
import { PerNetwork } from "@/components/perNetwork";
import { deploymentsByNetwork, factoryFor } from "@/lib/contracts";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "How Okean Perps works: pricing, trading, liquidations, vaults, launching a market, the two tiers, wind-down, networks and contracts, and risks.",
};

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
