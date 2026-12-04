import type { Metadata } from "next";
import { Suspense } from "react";
import { LaunchView } from "@/components/LaunchView";
import { deployments, factoryAddress } from "@/lib/contracts";
import { HAS_TEST_TOOLS } from "@/lib/network";

export const metadata: Metadata = {
  title: "Launch a market",
  description:
    "Launch an Okean Perps market for a token with a USDC pool on Elysium, on a preset risk tier.",
};

export default function LaunchPage() {
  return (
    // The token to show comes from the link, which a static page reads in the browser.
    <Suspense fallback={<p role="status">Loading&hellip;</p>}>
      <LaunchView
        factory={factoryAddress}
        launcher={HAS_TEST_TOOLS ? (deployments?.contracts.TestTokenLauncher ?? null) : null}
      />
    </Suspense>
  );
}
