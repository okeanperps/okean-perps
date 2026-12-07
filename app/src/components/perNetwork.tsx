import type { ReactNode } from "react";
import {
  ALL_NETWORK_KEYS,
  NETWORKS,
  NETWORK_KEYS,
  type NetworkKey,
  type NetworkSettings,
} from "@/lib/network";
import { ByNetwork } from "./ByNetwork";

/**
 * One version of a page part for each network this build serves, shown for the selected network.
 * Server pages use it to hand each network's addresses to the same view. With `withDemo`, the
 * demo networks get a version too, for the pages a demo market's link opens.
 */
export function PerNetwork({
  render,
  withDemo = false,
}: {
  render: (network: NetworkSettings) => ReactNode;
  withDemo?: boolean;
}) {
  const keys = withDemo ? ALL_NETWORK_KEYS : NETWORK_KEYS;
  const views: Partial<Record<NetworkKey, ReactNode>> = Object.fromEntries(
    keys.map((key) => [key, render(NETWORKS[key])]),
  );
  return <ByNetwork views={views} />;
}
