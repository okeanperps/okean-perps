import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";
import { LaunchView } from "@/components/LaunchView";
import { PerNetwork } from "@/components/perNetwork";
import { deploymentsByNetwork, factoryFor } from "@/lib/contracts";
import { HAS_TEST_TOOLS } from "@/lib/network";

export const metadata: Metadata = pageMetadata(
  "Launch a market",
  "Launch an Okean Perps market for a token with a dollar stablecoin pool, on a preset risk tier.",
  "/launch/",
);

export default function LaunchPage() {
  return (
    <PerNetwork
      render={(network) => (
        <LaunchView
          factory={factoryFor(network.KEY)}
          launcher={
            HAS_TEST_TOOLS
              ? (deploymentsByNetwork[network.KEY]?.contracts.TestTokenLauncher ?? null)
              : null
          }
        />
      )}
    />
  );
}
