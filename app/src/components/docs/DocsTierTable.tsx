"use client";

import dynamic from "next/dynamic";
import type { Address } from "viem";
import { DeploymentLabel } from "@/components/NetworkName";
import { PreviewEmpty } from "../PreviewEmpty";
import { TiersLoading } from "./DocsTiersLoading";

// The live table and its chain read load after the page, so the docs never wait on them.
const LiveTierTable = dynamic(() => import("./DocsLiveTiers").then((m) => m.LiveTierTable), {
  loading: () => <TiersLoading />,
});

export function DocsTierTable({ factory }: { factory: Address | null }) {
  if (factory === null) {
    return (
      <PreviewEmpty>
        Each tier&rsquo;s numbers are read from the market factory once <DeploymentLabel /> goes
        live.
      </PreviewEmpty>
    );
  }
  return <LiveTierTable factory={factory} />;
}
