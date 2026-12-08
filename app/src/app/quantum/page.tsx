import type { Metadata } from "next";
import { Suspense } from "react";
import { MarginTokenReader } from "@/components/MarginTokenReader";
import { PerNetwork } from "@/components/perNetwork";
import { QuantumAccountView, QuantumLoading } from "@/components/QuantumAccountView";
import { factoryFor } from "@/lib/contracts";
import { quantumFactoryFor } from "@/lib/quantumAccount";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata(
  "Quantum account",
  "A trading account for the Okean Perps demo markets whose margin can only leave with a quantum-resistant key: a hash-based signature from a master secret made in your browser.",
  "/quantum/",
);

export default function QuantumPage() {
  return (
    // The demo network comes from the link, which a static page reads in the browser.
    <Suspense fallback={<QuantumLoading />}>
      <PerNetwork
        withDemo
        render={(network) => (
          <>
            {network.IS_DEMO && (
              <MarginTokenReader factories={{ [network.KEY]: factoryFor(network.KEY) }} />
            )}
            <QuantumAccountView
              factory={quantumFactoryFor(network.KEY)}
              marketFactory={factoryFor(network.KEY)}
            />
          </>
        )}
      />
    </Suspense>
  );
}
