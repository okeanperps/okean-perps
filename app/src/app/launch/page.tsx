import type { Metadata } from "next";
import { Suspense } from "react";
import { LaunchView } from "@/components/LaunchView";
import { PerNetwork } from "@/components/perNetwork";
import { deploymentsByNetwork, factoryFor } from "@/lib/contracts";
import { HAS_TEST_TOOLS } from "@/lib/network";

export const metadata: Metadata = {
  title: "Launch a market",
  description:
    "Launch an Okean Perps market for a token with a dollar stablecoin pool, on a preset risk tier.",
};

export default function LaunchPage() {
  return (
    // The token to show comes from the link, which a static page reads in the browser.
    <Suspense fallback={<p role="status">Loading&hellip;</p>}>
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
    </Suspense>
  );
}
