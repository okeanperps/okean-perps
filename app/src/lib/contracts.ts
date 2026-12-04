import type { Address } from "viem";
import { parseDeployments, type Deployments } from "./deployments";

function load(): Deployments | null {
  // Inlined at build time from deployments/99801.json by next.config.ts; empty without it.
  const raw = process.env.OKEAN_DEPLOYMENTS;
  return raw ? parseDeployments(JSON.parse(raw)) : null;
}

/**
 * Addresses of our contracts on this build's network, checked when the app loads. Null in a
 * preview build made before the deployment: every page then shows its layout with empty states
 * and reads nothing from our contracts.
 */
export const deployments: Deployments | null = load();

/** The market factory, or null before the deployment. */
export const factoryAddress: Address | null = deployments?.contracts.MarketFactory ?? null;
