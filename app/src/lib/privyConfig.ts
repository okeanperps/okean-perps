import type { ConnectedWallet, PrivyClientConfig, User } from "@privy-io/react-auth";
import { buildChains, chainFor } from "./chain";
import type { NetworkKey } from "./network";

/** The theme's accent in hex, which Privy's login asks for: light and dark. */
const ACCENT = { light: "#006967", dark: "#40c1bd" } as const;

/**
 * Privy's settings for this build: our own chain definitions only (Robinhood Chain and Elysium on
 * mainnet, with the demo markets' Robinhood Chain testnet and Elysium testnet; Elysium testnet on
 * testnet), the selected network first, Ethereum-style wallets only,
 * and an embedded wallet made for a visitor who signs in without one. Which login methods are
 * offered (wallets, email, social accounts) is set in the Privy dashboard.
 */
export function privyConfig(network: NetworkKey, theme: "light" | "dark"): PrivyClientConfig {
  return {
    appearance: { theme, accentColor: ACCENT[theme], walletChainType: "ethereum-only" },
    embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
    supportedChains: [...buildChains],
    defaultChain: chainFor(network),
  };
}

/**
 * The wallet the page uses: one the signed-in Privy user has linked, never another. A browser
 * wallet that already knows this site is visible to Privy before anyone signs in; without
 * this choice it would connect on its own when Privy loads. Privy lists the most recently
 * connected wallet first, which is the one just picked at login.
 */
export function activeWallet({
  wallets,
  user,
}: {
  wallets: ConnectedWallet[];
  user: User | null;
}): ConnectedWallet | undefined {
  if (!user) return undefined;
  const linked = new Set(
    user.linkedAccounts.flatMap((account) =>
      account.type === "wallet" ? [account.address.toLowerCase()] : [],
    ),
  );
  return wallets.find((wallet) => linked.has(wallet.address.toLowerCase()));
}
