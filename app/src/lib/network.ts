/**
 * The networks a build serves. NEXT_PUBLIC_NETWORK picks the build: testnet (Elysium testnet only,
 * the default) or mainnet (Robinhood Chain and Elysium, chosen in the header). Each network is a
 * separate deployment with its own contracts and accounts; nothing moves between them. Everything
 * that differs between networks is read from here; nothing in this file loads chain code.
 *
 * A mainnet build also serves two demo networks, Robinhood Chain testnet and Elysium testnet, for
 * the demo markets: test tokens of no value, listed on the Markets page under their own heading.
 * They are never offered by the network switch; a demo market's link selects its network for that
 * page only (see selectedNetwork.ts).
 */

export type Build = "testnet" | "mainnet";
export type NetworkKey =
  "elysium-testnet" | "elysium" | "robinhood" | "robinhood-demo" | "elysium-demo";

export interface NetworkSettings {
  KEY: NetworkKey;
  IS_TESTNET: boolean;
  /** A demo network of a mainnet build: test tokens of no value, for the demo markets. */
  IS_DEMO: boolean;
  CHAIN_ID: number;
  /** The chain's name as pages show it. */
  CHAIN_NAME: string;
  /** The chain's name as it is given to wallets. */
  WALLET_CHAIN_NAME: string;
  /** How copy names the chain, e.g. "Elysium testnet did not answer". */
  CHAIN_LABEL: string;
  /** The chain's family, as "Built on …" names it: Elysium for both Elysium networks. */
  FAMILY: string;
  /** How copy names the deployment pages wait for, e.g. "the testnet deployment". */
  DEPLOYMENT_LABEL: string;
  DEFAULT_RPC_URL: string;
  /**
   * How fast the network's RPC takes calls without being refused, or null when it sets no limit
   * we meet: the page's reads go out at most `calls` at a time, `everyMs` apart. It applies to an
   * RPC set for the build too, which may be raised once that RPC's own limits are known.
   */
  RPC_PACE: { calls: number; everyMs: number } | null;
  /** The coin that pays for gas. */
  GAS_TOKEN: { name: string; symbol: string; decimals: number };
  /**
   * A test network's faucet for its gas coin, as the chain's own documentation publishes it;
   * null on a main network.
   */
  GAS_FAUCET: { name: string; url: string } | null;
  /** The network's block explorer, as the chain's own documentation publishes it. */
  EXPLORER_NAME: string;
  EXPLORER_URL: string;
  /** Where the explorer shows one address: this, then the address. */
  EXPLORER_ADDRESS_PREFIX: string;
  /** Where markets find their pools, as the docs name it. */
  DEX_LABEL: string;
}

/**
 * Elysium's public RPC answers a batch with HTTP 200 but refuses the calls in it ("Rate Limit
 * Exceeded", code -32017) once more than a few arrive together, and some at five a second kept up
 * for minutes. Batches of three, about four calls a second, pass almost always, and the transport
 * tries the rest again.
 */
const ELYSIUM_RPC_PACE = { calls: 3, everyMs: 750 };

const HYPE = { name: "HYPE", symbol: "HYPE", decimals: 18 };
const ETH = { name: "Ether", symbol: "ETH", decimals: 18 };

export const NETWORKS: Record<NetworkKey, NetworkSettings> = {
  "elysium-testnet": {
    KEY: "elysium-testnet",
    IS_TESTNET: true,
    IS_DEMO: false,
    CHAIN_ID: 99801,
    CHAIN_NAME: "Elysium Testnet",
    WALLET_CHAIN_NAME: "Elysium Testnet",
    CHAIN_LABEL: "Elysium testnet",
    FAMILY: "Elysium",
    DEPLOYMENT_LABEL: "the testnet deployment",
    DEFAULT_RPC_URL: "https://testnet-rpc.elysium.kinetiq.xyz",
    RPC_PACE: ELYSIUM_RPC_PACE,
    GAS_TOKEN: HYPE,
    GAS_FAUCET: {
      name: "Elysium testnet faucet",
      url: "https://elysium.kinetiq.xyz/testnet-faucet",
    },
    EXPLORER_NAME: "Elysium explorer",
    EXPLORER_URL: "https://elysium.kinetiq.xyz/testnet-explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/testnet-explorer/address/",
    DEX_LABEL: "the Elysium testnet Uniswap v3 factory",
  },
  elysium: {
    KEY: "elysium",
    IS_TESTNET: false,
    IS_DEMO: false,
    CHAIN_ID: 99901,
    CHAIN_NAME: "Elysium",
    WALLET_CHAIN_NAME: "Elysium",
    CHAIN_LABEL: "Elysium",
    FAMILY: "Elysium",
    DEPLOYMENT_LABEL: "the Elysium deployment",
    DEFAULT_RPC_URL: "https://rpc.elysium.kinetiq.xyz",
    RPC_PACE: ELYSIUM_RPC_PACE,
    GAS_TOKEN: HYPE,
    GAS_FAUCET: null,
    EXPLORER_NAME: "Elysium explorer",
    EXPLORER_URL: "https://elysium.kinetiq.xyz/explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/address/",
    DEX_LABEL: "Uniswap’s official v3 factory on Elysium",
  },
  robinhood: {
    KEY: "robinhood",
    IS_TESTNET: false,
    IS_DEMO: false,
    CHAIN_ID: 4663,
    CHAIN_NAME: "Robinhood Chain",
    WALLET_CHAIN_NAME: "Robinhood Chain",
    CHAIN_LABEL: "Robinhood Chain",
    FAMILY: "Robinhood Chain",
    DEPLOYMENT_LABEL: "the Robinhood Chain deployment",
    DEFAULT_RPC_URL: "https://rpc.mainnet.chain.robinhood.com",
    RPC_PACE: null,
    GAS_TOKEN: ETH,
    GAS_FAUCET: null,
    EXPLORER_NAME: "Robinhood Chain explorer",
    EXPLORER_URL: "https://robinhoodchain.blockscout.com",
    EXPLORER_ADDRESS_PREFIX: "https://robinhoodchain.blockscout.com/address/",
    DEX_LABEL: "Uniswap’s official v3 factory on Robinhood Chain",
  },
  // The demo networks: pages name them by their chain and "demo", wallets by their own names.
  "robinhood-demo": {
    KEY: "robinhood-demo",
    IS_TESTNET: true,
    IS_DEMO: true,
    CHAIN_ID: 46630,
    CHAIN_NAME: "Robinhood Chain demo",
    WALLET_CHAIN_NAME: "Robinhood Chain Testnet",
    CHAIN_LABEL: "Robinhood Chain demo",
    FAMILY: "Robinhood Chain",
    DEPLOYMENT_LABEL: "the Robinhood Chain demo",
    DEFAULT_RPC_URL: "https://rpc.testnet.chain.robinhood.com",
    RPC_PACE: null,
    GAS_TOKEN: ETH,
    GAS_FAUCET: {
      name: "Robinhood Chain testnet faucet",
      url: "https://faucet.testnet.chain.robinhood.com",
    },
    EXPLORER_NAME: "Robinhood Chain explorer",
    EXPLORER_URL: "https://explorer.testnet.chain.robinhood.com",
    EXPLORER_ADDRESS_PREFIX: "https://explorer.testnet.chain.robinhood.com/address/",
    DEX_LABEL: "our own copy of the Uniswap v3 factory",
  },
  "elysium-demo": {
    KEY: "elysium-demo",
    IS_TESTNET: true,
    IS_DEMO: true,
    CHAIN_ID: 99801,
    CHAIN_NAME: "Elysium demo",
    WALLET_CHAIN_NAME: "Elysium Testnet",
    CHAIN_LABEL: "Elysium demo",
    FAMILY: "Elysium",
    DEPLOYMENT_LABEL: "the Elysium demo",
    DEFAULT_RPC_URL: "https://testnet-rpc.elysium.kinetiq.xyz",
    RPC_PACE: ELYSIUM_RPC_PACE,
    GAS_TOKEN: HYPE,
    GAS_FAUCET: {
      name: "Elysium testnet faucet",
      url: "https://elysium.kinetiq.xyz/testnet-faucet",
    },
    EXPLORER_NAME: "Elysium explorer",
    EXPLORER_URL: "https://elysium.kinetiq.xyz/testnet-explorer",
    EXPLORER_ADDRESS_PREFIX: "https://elysium.kinetiq.xyz/testnet-explorer/address/",
    DEX_LABEL: "our own copy of the Uniswap v3 factory",
  },
};

/** The networks each build serves, the first being where a first visit starts. */
const BUILD_NETWORKS: Record<Build, readonly NetworkKey[]> = {
  testnet: ["elysium-testnet"],
  mainnet: ["robinhood", "elysium"],
};

/** The demo networks each build serves: a testnet build is all test tokens already. */
const BUILD_DEMO_NETWORKS: Record<Build, readonly NetworkKey[]> = {
  testnet: [],
  mainnet: ["robinhood-demo", "elysium-demo"],
};

export interface BuildSettings {
  BUILD: Build;
  IS_TESTNET: boolean;
  /** Whether test tools (test USDC faucet, test-token launcher) exist in this build. */
  HAS_TEST_TOOLS: boolean;
  /** Every network this build serves, the default first. The demo networks are not among them. */
  NETWORK_KEYS: readonly NetworkKey[];
  /** The demo networks this build serves, for the demo markets; none in a testnet build. */
  DEMO_NETWORK_KEYS: readonly NetworkKey[];
  /** Every network this build can read and write: NETWORK_KEYS, then DEMO_NETWORK_KEYS. */
  ALL_NETWORK_KEYS: readonly NetworkKey[];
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
  const demo = BUILD_DEMO_NETWORKS[name];
  return {
    BUILD: name,
    IS_TESTNET: name === "testnet",
    HAS_TEST_TOOLS: name === "testnet",
    NETWORK_KEYS: keys,
    DEMO_NETWORK_KEYS: demo,
    ALL_NETWORK_KEYS: [...keys, ...demo],
    DEFAULT_NETWORK: keys[0]!,
    CHAINS_LABEL: listLabel(keys.map((key) => NETWORKS[key].FAMILY)),
  };
}

function listLabel(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Shown on mainnet in the footer and on the order form, with the margin token's name. */
export function riskNotice(symbol: string | null): string {
  const margin = symbol ? `all the ${symbol} margin you deposit` : "all the margin you deposit";
  return `Smart contracts can contain bugs, and leveraged trading can lose ${margin}. Use only what you can afford to lose.`;
}

/** Shown on mainnet on the vault deposit form, with the margin token's name. */
export function vaultRiskNotice(symbol: string | null): string {
  const deposit = symbol ? `all the ${symbol} they deposit` : "all they deposit";
  return `Smart contracts can contain bugs, and liquidity providers can lose ${deposit}. Use only what you can afford to lose.`;
}

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
const current = buildFor(process.env.NEXT_PUBLIC_NETWORK);

export const BUILD = current.BUILD;
export const IS_TESTNET = current.IS_TESTNET;
export const HAS_TEST_TOOLS = current.HAS_TEST_TOOLS;
export const NETWORK_KEYS = current.NETWORK_KEYS;
export const DEMO_NETWORK_KEYS = current.DEMO_NETWORK_KEYS;
export const ALL_NETWORK_KEYS = current.ALL_NETWORK_KEYS;
export const DEFAULT_NETWORK = current.DEFAULT_NETWORK;
export const CHAINS_LABEL = current.CHAINS_LABEL;

/** The explorer page for `address` on `network`. */
export function explorerAddressUrl(network: NetworkSettings, address: string): string {
  return `${network.EXPLORER_ADDRESS_PREFIX}${address}`;
}

/** The explorer page for transaction `hash` on `network`, beside its address pages. */
export function explorerTxUrl(network: NetworkSettings, hash: string): string {
  return `${network.EXPLORER_ADDRESS_PREFIX.replace(/address\/$/, "tx/")}${hash}`;
}

/** The demo network of this build with chain ID `chainId`, or null. */
export function demoNetworkFor(chainId: number): NetworkKey | null {
  return DEMO_NETWORK_KEYS.find((key) => NETWORKS[key].CHAIN_ID === chainId) ?? null;
}

/**
 * A link to `path` (a market's trade or vault page) on `network`: a demo network's carries its
 * chain ID, so the page opens on that demo network.
 */
export function demoLink(path: string, network: NetworkKey): string {
  const { IS_DEMO, CHAIN_ID } = NETWORKS[network];
  if (!IS_DEMO) return path;
  return `${path}${path.includes("?") ? "&" : "?"}chain=${CHAIN_ID}`;
}
