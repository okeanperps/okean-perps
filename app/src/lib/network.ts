/**
 * The network this build is for, set at build time with NEXT_PUBLIC_NETWORK (testnet or
 * mainnet; testnet when unset). Everything that differs between the two is read from here.
 */

export type Network = "testnet" | "mainnet";

export interface NetworkSettings {
  NETWORK: Network;
  IS_TESTNET: boolean;
  CHAIN_ID: number;
  /** The chain's name as wallets show it. */
  CHAIN_NAME: string;
  /** How copy names the chain, e.g. "Elysium testnet did not answer". */
  CHAIN_LABEL: string;
  /** How copy names the deployment pages wait for, e.g. "the testnet deployment". */
  DEPLOYMENT_LABEL: string;
  DEFAULT_RPC_URL: string;
  /** Whether test tools (test USDC faucet, test-token launcher) exist on this network. */
  HAS_TEST_TOOLS: boolean;
  /** The network's block explorer, as Elysium's documentation publishes it. */
  EXPLORER_URL: string;
  /** Where the explorer shows one address: this, then the address. */
  EXPLORER_ADDRESS_PREFIX: string;
}

const SETTINGS: Record<Network, NetworkSettings> = {
  testnet: {
    NETWORK: "testnet",
    IS_TESTNET: true,
    CHAIN_ID: 99801,
    CHAIN_NAME: "Elysium Testnet",
    CHAIN_LABEL: "Elysium testnet",
    DEPLOYMENT_LABEL: "the testnet deployment",
    DEFAULT_RPC_URL: "https://testnet-rpc.elysium.kinetiq.xyz",
    HAS_TEST_TOOLS: true,
    EXPLORER_URL: "https://elysium.kinetiq.xyz/testnet-explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/testnet-explorer/address/",
  },
  mainnet: {
    NETWORK: "mainnet",
    IS_TESTNET: false,
    CHAIN_ID: 99901,
    CHAIN_NAME: "Elysium",
    CHAIN_LABEL: "Elysium",
    DEPLOYMENT_LABEL: "the deployment",
    DEFAULT_RPC_URL: "https://rpc.elysium.kinetiq.xyz",
    HAS_TEST_TOOLS: false,
    EXPLORER_URL: "https://elysium.kinetiq.xyz/explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/address/",
  },
};

/** The settings for `network`. Throws on anything but testnet or mainnet. */
export function settingsFor(network: string | undefined): NetworkSettings {
  const name = network || "testnet";
  if (name !== "testnet" && name !== "mainnet") {
    throw new Error(`NEXT_PUBLIC_NETWORK must be testnet or mainnet, not "${name}".`);
  }
  return SETTINGS[name];
}

/** Shown on mainnet in the footer and on the trade and vault pages. */
export const RISK_NOTICE =
  "Smart contracts can contain bugs, and leveraged trading can lose all the margin you deposit. Use only what you can afford to lose.";

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
const current = settingsFor(process.env.NEXT_PUBLIC_NETWORK);

export const NETWORK = current.NETWORK;
export const IS_TESTNET = current.IS_TESTNET;
export const CHAIN_ID = current.CHAIN_ID;
export const CHAIN_NAME = current.CHAIN_NAME;
export const CHAIN_LABEL = current.CHAIN_LABEL;
export const DEPLOYMENT_LABEL = current.DEPLOYMENT_LABEL;
export const DEFAULT_RPC_URL = current.DEFAULT_RPC_URL;
export const HAS_TEST_TOOLS = current.HAS_TEST_TOOLS;
export const EXPLORER_URL = current.EXPLORER_URL;
export const EXPLORER_ADDRESS_PREFIX = current.EXPLORER_ADDRESS_PREFIX;

/** The explorer page for `address` on this build's network. */
export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_ADDRESS_PREFIX}${address}`;
}
