/**
 * The wallet code (wagmi, its config and its connectors) loads on its own, never as part of a
 * page's start-up: after the page is interactive for a visitor with a wallet to restore, and
 * otherwise when they open the wallet menu or an action needs it. With browser wallets the first
 * load also restores a wallet connected on an earlier visit; with Privy, Privy's own code does.
 */
import type { Config } from "@wagmi/core";
import { PRIVY_APP_ID } from "./privy";

export interface Wallet {
  config: Config;
  core: typeof import("@wagmi/core");
}

let loading: Promise<Wallet> | null = null;

export function loadWallet(): Promise<Wallet> {
  loading ??= Promise.all([
    PRIVY_APP_ID ? import("./walletPrivy") : import("./wallet"),
    import("@wagmi/core"),
  ]).then(
    ([{ wagmiConfig }, core]) => {
      if (!PRIVY_APP_ID) void core.reconnect(wagmiConfig);
      return { config: wagmiConfig as Config, core };
    },
    (error: unknown) => {
      // A failed download is tried again on the next call.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Whether this browser has connected a wallet here before (wagmi keeps the last one's id). */
export function connectedBefore(): boolean {
  try {
    return localStorage.getItem("okean.recentConnectorId") !== null;
  } catch {
    return false;
  }
}
