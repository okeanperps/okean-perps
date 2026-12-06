"use client";

import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { WagmiProvider } from "@privy-io/wagmi";
import { useEffect, useState } from "react";
import { startWallet } from "@/hooks/useWallet";
import { setPrivyBridge } from "@/lib/privy";
import { activeWallet, privyConfig } from "@/lib/privyConfig";
import { selectedNetworkKey } from "@/lib/selectedNetwork";
import { wagmiConfig } from "@/lib/walletPrivy";

/**
 * Privy's login and its wagmi connection, loaded only when needed (see PrivyGate). It renders no
 * page content: Privy's login opens over the page, and the connected wallet reaches the rest of
 * the app through the shared wagmi configuration.
 */
export default function PrivyHost({ appId }: { appId: string }) {
  // Read once: Privy takes its settings when it starts.
  const [config] = useState(() =>
    privyConfig(
      selectedNetworkKey(),
      document.documentElement.dataset.theme === "light" ? "light" : "dark",
    ),
  );
  return (
    <PrivyProvider appId={appId} config={config}>
      {/* Only a wallet the signed-in user picked through Privy reaches the page. */}
      <WagmiProvider config={wagmiConfig} setActiveWalletForWagmi={activeWallet}>
        <Bridge />
      </WagmiProvider>
    </PrivyProvider>
  );
}

/** Hands Privy's state and actions to the page's store. */
function Bridge() {
  const { ready, authenticated, login, logout } = usePrivy();

  useEffect(() => {
    // The page follows the wagmi connection Privy keeps.
    startWallet();
    return () => setPrivyBridge(null);
  }, []);

  // Privy's login and logout change identity as it renders; the store keeps the latest and tells
  // the page only when readiness or sign-in changes, so this settles.
  useEffect(() => {
    setPrivyBridge({ ready, authenticated, login: () => login(), logout });
  }, [ready, authenticated, login, logout]);

  return null;
}
