"use client";

import dynamic from "next/dynamic";
import type { Address } from "viem";
import { useNetwork } from "@/hooks/useNetwork";
import { indexerConfigured } from "@/lib/indexer";
import type { NetworkKey } from "@/lib/network";
import { DeploymentLabel } from "./NetworkName";
import { PreviewEmpty } from "./PreviewEmpty";
import ui from "./ui.module.css";

// The figures and the chain code behind the market names load after the page.
const EarningsLive = dynamic(() => import("./EarningsView").then((m) => m.EarningsLive), {
  ssr: false,
  loading: () => (
    <p className={ui.empty} role="status">
      Reading earnings&hellip;
    </p>
  ),
});

/**
 * The earnings figures: the selected network's when it has an indexer, and the deployed demo
 * networks' (`demoNetworks`) that have one. A line instead when none has.
 */
export function EarningsSlot({
  factory,
  demoNetworks = [],
}: {
  factory: Address | null;
  demoNetworks?: readonly NetworkKey[];
}) {
  const network = useNetwork().KEY;
  const main = factory !== null && indexerConfigured(network) ? network : null;
  const demos = demoNetworks.filter((key) => key !== network && indexerConfigured(key));
  if (main === null && demos.length === 0) {
    return factory === null ? (
      <PreviewEmpty>
        Earnings show here once markets open on <DeploymentLabel />.
      </PreviewEmpty>
    ) : (
      <p className={ui.empty}>Earnings are not available yet.</p>
    );
  }
  return <EarningsLive main={main} demos={demos} />;
}
