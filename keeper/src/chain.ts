import {type Chain, defineChain} from "viem";

/** Kinetiq's Elysium testnet. Defined here on purpose: no library's built-in chain is used. */
export const ELYSIUM_TESTNET_ID = 99801;

/** The chain the keeper runs on: Elysium testnet, or a local test chain with another ID. */
export function keeperChain(chainId: number, rpcUrl: string): Chain {
  return defineChain({
    id: chainId,
    name: chainId === ELYSIUM_TESTNET_ID ? "Elysium Testnet" : `Local chain ${chainId}`,
    nativeCurrency: {name: "HYPE", symbol: "HYPE", decimals: 18},
    rpcUrls: {default: {http: [rpcUrl]}},
    testnet: true,
  });
}
