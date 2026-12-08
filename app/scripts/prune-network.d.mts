// Types for scripts/prune-network.mjs, which runs as plain JavaScript after each build.

export const TESTNET_ONLY_ROUTES: readonly string[];

/** The build's network, from the environment or the app's .env files as `next build` reads them. */
export function buildNetwork(appDir?: string): string;

/** Removes from `outDir` what a `network` build does not serve; returns the paths removed. */
export function prune(network: string, outDir: string): string[];
