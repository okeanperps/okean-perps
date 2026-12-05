import type { ReactNode } from "react";
import { NETWORKS, NETWORK_KEYS, type NetworkKey, type NetworkSettings } from "@/lib/network";
import { ByNetwork } from "./ByNetwork";

/**
 * One version of a page part for each network this build serves, shown for the selected network.
 * Server pages use it to hand each network's addresses to the same view.
 */
export function PerNetwork({ render }: { render: (network: NetworkSettings) => ReactNode }) {
  const views: Partial<Record<NetworkKey, ReactNode>> = Object.fromEntries(
    NETWORK_KEYS.map((key) => [key, render(NETWORKS[key])]),
  );
  return <ByNetwork views={views} />;
}
