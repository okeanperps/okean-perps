import { createConfig, createStorage, http, injected } from "@wagmi/core";
import { buildChains } from "./chain";

/**
 * Wallet and RPC configuration for every chain this build serves. Browser wallets only: they are
 * found through the standard wallet discovery event, and no third-party relay or project ID is
 * used.
 */
export const wagmiConfig = createConfig({
  chains: buildChains,
  connectors: [injected()],
  multiInjectedProviderDiscovery: true,
  transports: Object.fromEntries(buildChains.map((chain) => [chain.id, http()])),
  storage: createStorage({
    key: "okean",
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  }),
  ssr: true,
});
