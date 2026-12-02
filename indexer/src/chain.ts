import { createPublicClient, defineChain, http, type PublicClient } from "viem";

/**
 * Elysium testnet. Defined here on purpose: the "elysiumTestnet" some libraries ship
 * is a different chain.
 */
export const elysiumTestnet = defineChain({
  id: 99801,
  name: "Elysium Testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet-rpc.elysium.kinetiq.xyz"] } },
  testnet: true,
});

/** Read-only client. Calls made together go out as one JSON-RPC batch. */
export function createClient(rpcUrl: string): PublicClient {
  return createPublicClient({
    chain: elysiumTestnet,
    transport: http(rpcUrl, { batch: { batchSize: 100, wait: 0 }, retryCount: 3, retryDelay: 250 }),
  });
}
