import { defineChain, type Chain } from "viem";
import { envFor } from "./env";
import { ALL_NETWORK_KEYS, NETWORKS, type NetworkKey } from "./network";

/**
 * The chains this build serves: Elysium testnet (99801) in a testnet build; Robinhood Chain (4663)
 * and Elysium (99901) in a mainnet build, with the demo markets' Robinhood Chain testnet (46630)
 * and Elysium testnet (99801). Defined here on purpose: library chain lists carry a different
 * chain under the Elysium name.
 */
function define(key: NetworkKey): Chain {
  const n = NETWORKS[key];
  return defineChain({
    id: n.CHAIN_ID,
    name: n.WALLET_CHAIN_NAME,
    nativeCurrency: n.GAS_TOKEN,
    rpcUrls: { default: { http: [envFor(key).rpcUrl] } },
    blockExplorers: { default: { name: n.EXPLORER_NAME, url: n.EXPLORER_URL } },
    testnet: n.IS_TESTNET,
  });
}

const chains = new Map<NetworkKey, Chain>(ALL_NETWORK_KEYS.map((key) => [key, define(key)]));

/** The chain for `key`. Throws for a network this build does not serve. */
export function chainFor(key: NetworkKey): Chain {
  const chain = chains.get(key);
  if (!chain) throw new Error(`This build does not serve ${NETWORKS[key].CHAIN_NAME}.`);
  return chain;
}

/** Every chain this build serves, the default first and the demo networks' last. */
export const buildChains = ALL_NETWORK_KEYS.map(chainFor) as [Chain, ...Chain[]];
