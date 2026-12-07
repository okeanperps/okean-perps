import type { Address } from "viem";
import { parseDeployments, type DeploymentsByNetwork } from "./deployments";
import { ALL_NETWORK_KEYS, NETWORKS, NETWORK_KEYS, type NetworkKey } from "./network";

function load(): DeploymentsByNetwork {
  // Inlined at build time by next.config.ts from each chain's deployments file, as a JSON object
  // keyed by chain ID; empty when no chain of the build has one.
  const raw = process.env.OKEAN_DEPLOYMENTS;
  const files: Record<string, unknown> = raw ? JSON.parse(raw) : {};
  return Object.fromEntries(
    ALL_NETWORK_KEYS.map((key) => {
      const file = files[String(NETWORKS[key].CHAIN_ID)];
      return [key, file === undefined ? null : parseDeployments(file, key)];
    }),
  );
}

/**
 * Addresses of our contracts on each network this build serves, checked when pages are built.
 * Null for a network not deployed yet: its pages then show their layout with empty states and
 * read nothing from our contracts.
 */
export const deploymentsByNetwork: DeploymentsByNetwork = load();

/** `key`'s market factory, or null before its deployment. */
export function factoryFor(key: NetworkKey): Address | null {
  return deploymentsByNetwork[key]?.contracts.MarketFactory ?? null;
}

/** Each network's market factory, null before its deployment. The demo networks are not here. */
export const factoriesByNetwork: Partial<Record<NetworkKey, Address | null>> = Object.fromEntries(
  NETWORK_KEYS.map((key) => [key, factoryFor(key)]),
);
