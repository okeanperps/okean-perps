import { createPublicClient, defineChain, http, type Chain, type PublicClient } from "viem";

export const ELYSIUM_TESTNET_ID = 99801;
export const ELYSIUM_MAINNET_ID = 99901;

/** The chains the indexer runs on, by chain id. Testnet is the default. */
export const ELYSIUM_CHAIN_IDS = [ELYSIUM_TESTNET_ID, ELYSIUM_MAINNET_ID] as const;
export type ElysiumChainId = (typeof ELYSIUM_CHAIN_IDS)[number];

const NETWORKS: Record<ElysiumChainId, { name: string; rpc: string; testnet: boolean }> = {
  [ELYSIUM_TESTNET_ID]: { name: "Elysium Testnet", rpc: "https://testnet-rpc.elysium.kinetiq.xyz", testnet: true },
  [ELYSIUM_MAINNET_ID]: { name: "Elysium Mainnet", rpc: "https://rpc.elysium.kinetiq.xyz", testnet: false },
};

export function isElysiumChainId(id: number): id is ElysiumChainId {
  return (ELYSIUM_CHAIN_IDS as readonly number[]).includes(id);
}

/**
 * The Elysium chain with this id. Defined here on purpose: the "elysiumTestnet" some libraries
 * ship is a different chain.
 */
export function elysiumChain(id: ElysiumChainId): Chain {
  const network = NETWORKS[id];
  return defineChain({
    id,
    name: network.name,
    nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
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
