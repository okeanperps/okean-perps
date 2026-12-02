import { defineChain } from "viem";
import { env } from "./env";

/**
 * Elysium testnet, defined here on purpose: library chain lists carry a different chain under
 * the Elysium name.
 */
export const elysiumTestnet = defineChain({
  id: 99801,
  name: "Elysium Testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: [env.rpcUrl] },
  },
  testnet: true,
});
