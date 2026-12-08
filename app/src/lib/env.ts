import { ALL_NETWORK_KEYS, NETWORKS, type NetworkKey } from "./network";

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
  // The demo networks of a mainnet build; Elysium testnet's shares the testnet build's variable.
  "robinhood-demo": {
    variable: "NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL",
    value: process.env.NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL,
  },
  "elysium-demo": {
    variable: "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL",
    value: process.env.NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL,
  },
};

// The Elysium indexer (testnet in a testnet build, mainnet in a mainnet build), Robinhood Chain's,
// and, in a mainnet build, one for each demo network: each indexer follows one chain. All are
// optional; without one, a network's markets are still read from the chain alone.
const INDEXER: Partial<Record<NetworkKey, { variable: string; value: string | undefined }>> = {
  "elysium-testnet": {
    variable: "NEXT_PUBLIC_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_INDEXER_URL,
  },
  elysium: { variable: "NEXT_PUBLIC_INDEXER_URL", value: process.env.NEXT_PUBLIC_INDEXER_URL },
  robinhood: {
    variable: "NEXT_PUBLIC_ROBINHOOD_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_ROBINHOOD_INDEXER_URL,
  },
  "elysium-demo": {
    variable: "NEXT_PUBLIC_ELYSIUM_DEMO_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_ELYSIUM_DEMO_INDEXER_URL,
  },
  "robinhood-demo": {
    variable: "NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL",
    value: process.env.NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL,
  },
};

// Checked by hand rather than with a schema library: this runs in every page, and a schema
// library here would add to the code every page loads.
function httpUrl(name: string, value: string): string {
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(`${name} must be an http(s) URL; see .env.example`);
  }
  return value;
}

export interface NetworkEnv {
  rpcUrl: string;
  /** Optional: without an indexer, history and 24 h figures are hidden and the rest still works. */
  indexerUrl: string | undefined;
}

function parse(key: NetworkKey): NetworkEnv {
  const indexer = INDEXER[key];
  return {
    rpcUrl: httpUrl(RPC[key].variable, RPC[key].value || NETWORKS[key].DEFAULT_RPC_URL),
    indexerUrl: indexer?.value
      ? httpUrl(indexer.variable, indexer.value).replace(/\/+$/, "")
      : undefined,
  };
}

/** The RPC and indexer for each network this build serves, checked when the app loads. */
export const env: Partial<Record<NetworkKey, NetworkEnv>> = Object.fromEntries(
  ALL_NETWORK_KEYS.map((key) => [key, parse(key)]),
);

export function envFor(key: NetworkKey): NetworkEnv {
  const found = env[key];
  if (!found) throw new Error(`This build does not serve ${NETWORKS[key].CHAIN_NAME}.`);
  return found;
}
