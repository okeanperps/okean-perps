import { createConfig, createStorage, injected } from "@wagmi/core";
import { buildChains } from "./chain";
import { ALL_NETWORK_KEYS, NETWORKS } from "./network";
import { transportFor } from "./rpc";

/**
 * Wallet and RPC configuration for every chain this build serves. Browser wallets only: they are
 * found through the standard wallet discovery event, and no third-party relay or project ID is
 * used.
 */
export const wagmiConfig = createConfig({
  chains: buildChains,
  connectors: [injected()],
  multiInjectedProviderDiscovery: true,
  // The same paced, retried transport as the page's reads, so wallet requests share its pace.
  transports: Object.fromEntries(
    ALL_NETWORK_KEYS.map((key) => [NETWORKS[key].CHAIN_ID, transportFor(key)]),
  ),
  storage: createStorage({
    key: "okean",
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  }),
  ssr: true,
});
