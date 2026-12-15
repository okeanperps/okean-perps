import {type Chain, defineChain} from "viem";

/** The chains Okean Perps runs on. Defined here on purpose: no library's built-in chain is used. */
export const ELYSIUM_TESTNET_ID = 99801;
export const ELYSIUM_MAINNET_ID = 99901;
export const ROBINHOOD_MAINNET_ID = 4663;
export const ROBINHOOD_TESTNET_ID = 46630;

interface ChainInfo {
  name: string;
  currency: {name: string; symbol: string; decimals: number};
  testnet: boolean;
}

const HYPE = {name: "HYPE", symbol: "HYPE", decimals: 18};
const ETH = {name: "Ether", symbol: "ETH", decimals: 18};

const chains: Record<number, ChainInfo> = {
  [ELYSIUM_TESTNET_ID]: {name: "Elysium Testnet", currency: HYPE, testnet: true},
  [ELYSIUM_MAINNET_ID]: {name: "Elysium", currency: HYPE, testnet: false},
  [ROBINHOOD_MAINNET_ID]: {name: "Robinhood Chain", currency: ETH, testnet: false},
  [ROBINHOOD_TESTNET_ID]: {name: "Robinhood Chain Testnet", currency: ETH, testnet: true},
};

/** The chain IDs the keeper runs on. Each is a separate deployment. */
export const KEEPER_CHAIN_IDS = [
  ELYSIUM_TESTNET_ID,
  ELYSIUM_MAINNET_ID,
  ROBINHOOD_MAINNET_ID,
  ROBINHOOD_TESTNET_ID,
] as const;

/**
 * The only chains where demo price moves may run: the two testnets, whose demo markets price
 * from test pools nobody else trades in. Never a mainnet.
 */
export const DEMO_PRICE_CHAIN_IDS = [ROBINHOOD_TESTNET_ID, ELYSIUM_TESTNET_ID] as const;

/** Throws unless demo price moves may run on `chainId`. */
export function assertDemoPricesChain(chainId: number): void {
  if (!(DEMO_PRICE_CHAIN_IDS as readonly number[]).includes(chainId)) {
    throw new Error(
      `DEMO_PRICES runs only on the testnets ${DEMO_PRICE_CHAIN_IDS.join(" and ")}; refused on chain ${chainId}`,
    );
  }
}

/** The chain with this ID, served by `rpcUrl`. Throws for a chain the keeper does not run on. */
export function keeperChain(chainId: number, rpcUrl: string): Chain {
  const info = chains[chainId];
  if (info === undefined) throw new Error(`Chain ${chainId} is not supported`);
  return defineChain({
    id: chainId,
    name: info.name,
    nativeCurrency: info.currency,
    rpcUrls: {default: {http: [rpcUrl]}},
    testnet: info.testnet,
  });
}
