"use client";

import dynamic from "next/dynamic";
import type { Address } from "viem";
import { useNetwork } from "@/hooks/useNetwork";
import { indexerConfigured } from "@/lib/indexer";
import { ChainLabel, DeploymentLabel } from "./NetworkName";
import { PreviewEmpty } from "./PreviewEmpty";
import ui from "./ui.module.css";

// The figures and the chain code behind the market names load after the page.
const EarningsLive = dynamic(() => import("./EarningsView").then((m) => m.EarningsLive), {
  ssr: false,
  loading: () => (
    <p className={ui.empty} role="status">
      Reading earnings on <ChainLabel />
      &hellip;
    </p>
  ),
});

/** The earnings figures for the selected network, or a line saying why there are none. */
export function EarningsSlot({ factory }: { factory: Address | null }) {
  const network = useNetwork().KEY;
  if (factory === null) {
    return (
      <PreviewEmpty>
        Earnings show here once markets open on <DeploymentLabel />.
      </PreviewEmpty>
    );
  }
  if (!indexerConfigured(network)) {
    return <p className={ui.empty}>Earnings are not available yet.</p>;
  }
  return <EarningsLive factory={factory} />;
}
