import { createConfig } from "@privy-io/wagmi";
import { createStorage } from "wagmi";
import { buildChains } from "./chain";
import { ALL_NETWORK_KEYS, NETWORKS } from "./network";
import { transportFor } from "./rpc";

/**
 * Wallet and RPC configuration when wallets come through Privy: the same chains and storage as the
 * browser-wallet configuration, with Privy's login supplying the connected wallet.
 */
export const wagmiConfig = createConfig({
  chains: buildChains,
  // The same paced, retried transport as the page's reads, so wallet requests share its pace.
  transports: Object.fromEntries(
    ALL_NETWORK_KEYS.map((key) => [NETWORKS[key].CHAIN_ID, transportFor(key)]),
  ),
  storage: createStorage({
    key: "okean",
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  }),
});
