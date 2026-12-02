import { createConfig, createStorage, http, injected } from "@wagmi/core";
import { elysiumTestnet } from "./chain";

/**
 * Wallet and RPC configuration. Browser wallets only: they are found through the standard
 * wallet discovery event, and no third-party relay or project ID is used.
 */
export const wagmiConfig = createConfig({
  chains: [elysiumTestnet],
  connectors: [injected()],
  multiInjectedProviderDiscovery: true,
  transports: {
    [elysiumTestnet.id]: http(),
  },
  storage: createStorage({
    key: "okean",
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  }),
  ssr: true,
});
