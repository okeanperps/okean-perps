import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// The network this build is for (NEXT_PUBLIC_NETWORK, testnet by default) picks its chain's
// deployments file; DEPLOYMENTS_FILE points elsewhere, such as a local chain. The file is baked
// into the build and checked against the app's schema when pages load. Without it the app builds
// as a preview with empty states.
const CHAIN_IDS = { testnet: 99801, mainnet: 99901 } as const;
const network = process.env.NEXT_PUBLIC_NETWORK || "testnet";
if (network !== "testnet" && network !== "mainnet") {
  throw new Error(`NEXT_PUBLIC_NETWORK must be testnet or mainnet, not "${network}".`);
}
const deploymentsPath = resolve(
  process.env.DEPLOYMENTS_FILE ??
    resolve(import.meta.dirname, `../deployments/${CHAIN_IDS[network]}.json`),
);

function readDeployments(): string {
  if (!existsSync(deploymentsPath)) return "";
  try {
    return JSON.stringify(JSON.parse(readFileSync(deploymentsPath, "utf8")));
  } catch (error) {
    throw new Error("The deployments file is not valid JSON.", { cause: error });
  }
}

// A static site: no server and no API routes, so any static host can serve a copy.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  env: { OKEAN_DEPLOYMENTS: readDeployments() },
};

export default nextConfig;
