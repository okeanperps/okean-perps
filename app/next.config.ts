import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";
import { marginSymbols } from "./scripts/margin-symbols.mjs";

// The build (NEXT_PUBLIC_NETWORK, testnet by default) picks its chains' deployments files: Elysium
// testnet's for a testnet build; Robinhood Chain's and Elysium's for a mainnet build, with the demo
// markets' Robinhood Chain testnet and Elysium testnet. DEPLOYMENTS_FILE points a testnet build
// elsewhere, such as a local chain. The files are baked into the build and checked against the
// app's schema when pages are built. A chain without its file builds as a preview with empty
// states.
const BUILD_CHAIN_IDS = { testnet: [99801], mainnet: [4663, 99901, 46630, 99801] } as const;
const build = process.env.NEXT_PUBLIC_NETWORK || "testnet";
if (build !== "testnet" && build !== "mainnet") {
  throw new Error(`NEXT_PUBLIC_NETWORK must be testnet or mainnet, not "${build}".`);
}
if (build === "mainnet" && process.env.DEPLOYMENTS_FILE) {
  throw new Error("DEPLOYMENTS_FILE is for testnet builds only.");
}
const chainIds: readonly number[] = BUILD_CHAIN_IDS[build];

function readDeployments(): Record<number, { contracts?: Record<string, unknown> }> {
  const files: Record<number, { contracts?: Record<string, unknown> }> = {};
  for (const chainId of chainIds) {
    const path = resolve(
      (build === "testnet" && process.env.DEPLOYMENTS_FILE) ||
        resolve(import.meta.dirname, `../deployments/${chainId}.json`),
    );
    if (!existsSync(path)) continue;
    try {
      files[chainId] = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      throw new Error(`The deployments file for chain ${chainId} is not valid JSON.`, {
        cause: error,
      });
    }
  }
  return files;
}
const deployments = readDeployments();

// The stablecoin pools on each chain's accepted Uniswap v3 factory, and the stablecoin's symbol,
// read by scripts/launch-pools.mjs before every build (`npm run build` runs it first). The pool
// list goes only to the code that shows it; the symbols, a few bytes, let pages be prerendered
// naming the stablecoin. Without the file, as in `next dev`, neither is known at build.
function readLaunchPools(): { pools: string; symbols: Record<string, unknown> } {
  const path = resolve(import.meta.dirname, "src/generated/launch-pools.json");
  if (!existsSync(path)) return { pools: "", symbols: {} };
  const lists: Record<string, { stablecoinSymbol?: unknown }> = JSON.parse(
    readFileSync(path, "utf8"),
  );
  const symbols = Object.fromEntries(
    Object.entries(lists).map(([chainId, list]) => [chainId, list.stablecoinSymbol]),
  );
  return { pools: JSON.stringify(lists), symbols };
}
const launchPools = readLaunchPools();

// A static site: no server and no API routes, so any static host can serve a copy.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  env: {
    OKEAN_DEPLOYMENTS: Object.keys(deployments).length > 0 ? JSON.stringify(deployments) : "",
    OKEAN_LAUNCH_POOLS: launchPools.pools,
    // The chain's own read where the build made one, else the test token its deployments list.
    OKEAN_MARGIN_SYMBOLS: JSON.stringify(marginSymbols(deployments, launchPools.symbols)),
  },
};

export default nextConfig;
