import { createPublicClient, defineChain, http, type Chain, type PublicClient } from "viem";

export const ELYSIUM_TESTNET_ID = 99801;
export const ELYSIUM_MAINNET_ID = 99901;
export const ROBINHOOD_MAINNET_ID = 4663;

/** The chains the indexer runs on, by chain id. Elysium testnet is the default. */
export const CHAIN_IDS = [ELYSIUM_TESTNET_ID, ELYSIUM_MAINNET_ID, ROBINHOOD_MAINNET_ID] as const;
export type ChainId = (typeof CHAIN_IDS)[number];

const HYPE = { name: "HYPE", symbol: "HYPE", decimals: 18 };
const ETH = { name: "Ether", symbol: "ETH", decimals: 18 };

const NETWORKS: Record<ChainId, { name: string; rpc: string; currency: typeof ETH; testnet: boolean }> = {
  [ELYSIUM_TESTNET_ID]: {
    name: "Elysium Testnet",
    rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
    currency: HYPE,
    testnet: true,
  },
  [ELYSIUM_MAINNET_ID]: { name: "Elysium Mainnet", rpc: "https://rpc.elysium.kinetiq.xyz", currency: HYPE, testnet: false },
  [ROBINHOOD_MAINNET_ID]: {
    name: "Robinhood Chain",
    rpc: "https://rpc.mainnet.chain.robinhood.com",
    currency: ETH,
    testnet: false,
  },
};

export function isChainId(id: number): id is ChainId {
  return (CHAIN_IDS as readonly number[]).includes(id);
}

/**
 * The chain with this id. Every chain is defined here on purpose: the "elysiumTestnet" some
 * libraries ship is a different chain.
 */
export function chainById(id: ChainId): Chain {
  const network = NETWORKS[id];
  return defineChain({
    id,
    name: network.name,
    nativeCurrency: network.currency,
    rpcUrls: { default: { http: [network.rpc] } },
    testnet: network.testnet,
  });
}

/** Read-only client. Calls made together go out as one JSON-RPC batch. */
export function createClient(chain: Chain, rpcUrl: string): PublicClient {
  return createPublicClient({
    chain,
    transport: http(rpcUrl, { batch: { batchSize: 100, wait: 0 }, retryCount: 3, retryDelay: 250 }),
  });
}
