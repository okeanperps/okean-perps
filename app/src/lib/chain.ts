import { defineChain } from "viem";
import { env } from "./env";
import { CHAIN_ID, CHAIN_NAME, EXPLORER_URL, IS_TESTNET } from "./network";

/**
 * The Elysium chain this build is for: testnet (99801) or mainnet (99901), set by
 * NEXT_PUBLIC_NETWORK. Defined here on purpose: library chain lists carry a different chain under
 * the Elysium name.
 */
export const elysium = defineChain({
  id: CHAIN_ID,
  name: CHAIN_NAME,
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: [env.rpcUrl] },
  },
  blockExplorers: {
    default: { name: "Elysium explorer", url: EXPLORER_URL },
  },
  testnet: IS_TESTNET,
});
