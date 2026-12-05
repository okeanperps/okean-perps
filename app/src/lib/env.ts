import { z } from "zod";
import { NETWORKS, NETWORK_KEYS, type NetworkKey } from "./network";

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
// Each network has its own RPC and indexer variables, so one network's URL is never used for
// another.
const RPC: Record<NetworkKey, { variable: string; value: string | undefined }> = {
  "elysium-testnet": {
    variable: "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL",
    value: process.env.NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL,
  },
  elysium: {
    variable: "NEXT_PUBLIC_ELYSIUM_RPC_URL",
    value: process.env.NEXT_PUBLIC_ELYSIUM_RPC_URL,
  },
  robinhood: {
    variable: "NEXT_PUBLIC_ROBINHOOD_RPC_URL",
    value: process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL,
  },
};

// The Elysium indexer (testnet in a testnet build, mainnet in a mainnet build) and Robinhood
// Chain's: each indexer follows one chain.
const INDEXER: Record<NetworkKey, { variable: string; value: string | undefined }> = {
  "elysium-testnet": {
    variable: "NEXT_PUBLIC_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_INDEXER_URL,
  },
  elysium: { variable: "NEXT_PUBLIC_INDEXER_URL", value: process.env.NEXT_PUBLIC_INDEXER_URL },
  robinhood: {
    variable: "NEXT_PUBLIC_ROBINHOOD_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_ROBINHOOD_INDEXER_URL,
  },
};

const httpUrl = (name: string) =>
  z.url({
    protocol: /^https?$/,
    error: `${name} must be an http(s) URL; see .env.example`,
  });

export interface NetworkEnv {
  rpcUrl: string;
  /** Optional: without an indexer, history and 24 h figures are hidden and the rest still works. */
  indexerUrl: string | undefined;
}

function parse(key: NetworkKey): NetworkEnv {
  return {
    rpcUrl: httpUrl(RPC[key].variable).parse(RPC[key].value || NETWORKS[key].DEFAULT_RPC_URL),
    indexerUrl: httpUrl(INDEXER[key].variable)
      .transform((url) => url.replace(/\/+$/, ""))
      .optional()
      .parse(INDEXER[key].value || undefined),
  };
}

/** The RPC and indexer for each network this build serves, checked when the app loads. */
export const env: Partial<Record<NetworkKey, NetworkEnv>> = Object.fromEntries(
  NETWORK_KEYS.map((key) => [key, parse(key)]),
);

export function envFor(key: NetworkKey): NetworkEnv {
  const found = env[key];
  if (!found) throw new Error(`This build does not serve ${NETWORKS[key].CHAIN_NAME}.`);
  return found;
}
