/**
 * The networks a build serves. NEXT_PUBLIC_NETWORK picks the build: testnet (Elysium testnet only,
 * the default) or mainnet (Robinhood Chain and Elysium, chosen in the header). Each network is a
 * separate deployment with its own contracts and accounts; nothing moves between them. Everything
 * that differs between networks is read from here; nothing in this file loads chain code.
 */

export type Build = "testnet" | "mainnet";
export type NetworkKey = "elysium-testnet" | "elysium" | "robinhood";

export interface NetworkSettings {
  KEY: NetworkKey;
  IS_TESTNET: boolean;
  CHAIN_ID: number;
  /** The chain's name as wallets show it. */
  CHAIN_NAME: string;
  /** How copy names the chain, e.g. "Elysium testnet did not answer". */
  CHAIN_LABEL: string;
  /** The chain's family, as "Built on …" names it: Elysium for both Elysium networks. */
  FAMILY: string;
  /** How copy names the deployment pages wait for, e.g. "the testnet deployment". */
  DEPLOYMENT_LABEL: string;
  DEFAULT_RPC_URL: string;
  /** The coin that pays for gas. */
  GAS_TOKEN: { name: string; symbol: string; decimals: number };
  /** The network's block explorer, as the chain's own documentation publishes it. */
  EXPLORER_NAME: string;
  EXPLORER_URL: string;
  /** Where the explorer shows one address: this, then the address. */
  EXPLORER_ADDRESS_PREFIX: string;
  /** Where markets find their pools, as the docs name it. */
  DEX_LABEL: string;
}

const HYPE = { name: "HYPE", symbol: "HYPE", decimals: 18 };
const ETH = { name: "Ether", symbol: "ETH", decimals: 18 };

export const NETWORKS: Record<NetworkKey, NetworkSettings> = {
  "elysium-testnet": {
    KEY: "elysium-testnet",
    IS_TESTNET: true,
    CHAIN_ID: 99801,
    CHAIN_NAME: "Elysium Testnet",
    CHAIN_LABEL: "Elysium testnet",
    FAMILY: "Elysium",
    DEPLOYMENT_LABEL: "the testnet deployment",
    DEFAULT_RPC_URL: "https://testnet-rpc.elysium.kinetiq.xyz",
    GAS_TOKEN: HYPE,
    EXPLORER_NAME: "Elysium explorer",
    EXPLORER_URL: "https://elysium.kinetiq.xyz/testnet-explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/testnet-explorer/address/",
    DEX_LABEL: "the Elysium testnet Uniswap v3 factory",
  },
  elysium: {
    KEY: "elysium",
    IS_TESTNET: false,
    CHAIN_ID: 99901,
    CHAIN_NAME: "Elysium",
    CHAIN_LABEL: "Elysium",
    FAMILY: "Elysium",
    DEPLOYMENT_LABEL: "the Elysium deployment",
    DEFAULT_RPC_URL: "https://rpc.elysium.kinetiq.xyz",
    GAS_TOKEN: HYPE,
    EXPLORER_NAME: "Elysium explorer",
    EXPLORER_URL: "https://elysium.kinetiq.xyz/explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/address/",
    DEX_LABEL: "Uniswap’s official v3 factory on Elysium",
  },
  robinhood: {
    KEY: "robinhood",
    IS_TESTNET: false,
    CHAIN_ID: 4663,
    CHAIN_NAME: "Robinhood Chain",
    CHAIN_LABEL: "Robinhood Chain",
    FAMILY: "Robinhood Chain",
    DEPLOYMENT_LABEL: "the Robinhood Chain deployment",
    DEFAULT_RPC_URL: "https://rpc.mainnet.chain.robinhood.com",
    GAS_TOKEN: ETH,
    EXPLORER_NAME: "Robinhood Chain explorer",
    EXPLORER_URL: "https://robinhoodchain.blockscout.com",
    EXPLORER_ADDRESS_PREFIX: "https://robinhoodchain.blockscout.com/address/",
    DEX_LABEL: "Uniswap’s official v3 factory on Robinhood Chain",
  },
};

/** The networks each build serves, the first being where a first visit starts. */
const BUILD_NETWORKS: Record<Build, readonly NetworkKey[]> = {
  testnet: ["elysium-testnet"],
  mainnet: ["robinhood", "elysium"],
};

export interface BuildSettings {
  BUILD: Build;
  IS_TESTNET: boolean;
  /** Whether test tools (test USDC faucet, test-token launcher) exist in this build. */
  HAS_TEST_TOOLS: boolean;
  /** Every network this build serves, the default first. */
  NETWORK_KEYS: readonly NetworkKey[];
  DEFAULT_NETWORK: NetworkKey;
  /** How "Built on …" and the headline name the build's chains, e.g. "Robinhood Chain and Elysium". */
  CHAINS_LABEL: string;
}

/** The settings for `build`. Throws on anything but testnet or mainnet. */
export function buildFor(build: string | undefined): BuildSettings {
  const name = build || "testnet";
  if (name !== "testnet" && name !== "mainnet") {
    throw new Error(`NEXT_PUBLIC_NETWORK must be testnet or mainnet, not "${name}".`);
  }
  const keys = BUILD_NETWORKS[name];
  return {
    BUILD: name,
    IS_TESTNET: name === "testnet",
    HAS_TEST_TOOLS: name === "testnet",
    NETWORK_KEYS: keys,
    DEFAULT_NETWORK: keys[0]!,
    CHAINS_LABEL: listLabel(keys.map((key) => NETWORKS[key].FAMILY)),
  };
}

function listLabel(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Shown on mainnet in the footer and on the markets and vault pages, with the margin token's name. */
export function riskNotice(symbol: string | null): string {
  const margin = symbol ? `all the ${symbol} margin you deposit` : "all the margin you deposit";
  return `Smart contracts can contain bugs, and leveraged trading can lose ${margin}. Use only what you can afford to lose.`;
}

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
const current = buildFor(process.env.NEXT_PUBLIC_NETWORK);

export const BUILD = current.BUILD;
export const IS_TESTNET = current.IS_TESTNET;
export const HAS_TEST_TOOLS = current.HAS_TEST_TOOLS;
export const NETWORK_KEYS = current.NETWORK_KEYS;
export const DEFAULT_NETWORK = current.DEFAULT_NETWORK;
export const CHAINS_LABEL = current.CHAINS_LABEL;

/** The explorer page for `address` on `network`. */
export function explorerAddressUrl(network: NetworkSettings, address: string): string {
  return `${network.EXPLORER_ADDRESS_PREFIX}${address}`;
}
