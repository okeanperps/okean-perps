import {type Chain, defineChain} from "viem";

/** Kinetiq's Elysium chains. Defined here on purpose: no library's built-in chain is used. */
export const ELYSIUM_TESTNET_ID = 99801;
export const ELYSIUM_MAINNET_ID = 99901;

const names: Record<number, string> = {
  [ELYSIUM_TESTNET_ID]: "Elysium Testnet",
  [ELYSIUM_MAINNET_ID]: "Elysium",
};

/** The chain IDs the keeper runs on. */
export const ELYSIUM_CHAIN_IDS = [ELYSIUM_TESTNET_ID, ELYSIUM_MAINNET_ID] as const;

/** The Elysium chain with this ID, served by `rpcUrl`. Throws for any other chain. */
export function keeperChain(chainId: number, rpcUrl: string): Chain {
  const name = names[chainId];
  if (name === undefined) throw new Error(`Chain ${chainId} is not an Elysium chain`);
  return defineChain({
    id: chainId,
    name,
    nativeCurrency: {name: "HYPE", symbol: "HYPE", decimals: 18},
    rpcUrls: {default: {http: [rpcUrl]}},
    testnet: chainId === ELYSIUM_TESTNET_ID,
  });
}
