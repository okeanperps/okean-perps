import { createConfig } from "@privy-io/wagmi";
import { createStorage, http } from "wagmi";
import { buildChains } from "./chain";

/**
 * Wallet and RPC configuration when wallets come through Privy: the same chains and storage as the
 * browser-wallet configuration, with Privy's login supplying the connected wallet.
 */
export const wagmiConfig = createConfig({
  chains: buildChains,
  transports: Object.fromEntries(buildChains.map((chain) => [chain.id, http()])),
  storage: createStorage({
    key: "okean",
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  }),
});
