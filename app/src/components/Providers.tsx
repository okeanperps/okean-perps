"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import type { Address } from "viem";
import type { NetworkKey } from "@/lib/network";
import { connectedBefore } from "@/lib/walletLoader";
import { startWallet } from "@/hooks/useWallet";
import { PRIVY_APP_ID } from "@/lib/privy";
import { PrivyGate } from "./PrivyGate";

// The margin token is read with the chain code, which loads after the page.
const MarginTokenReader = dynamic(
  () => import("./MarginTokenReader").then((m) => m.MarginTokenReader),
  { ssr: false },
);

export function Providers({
  children,
  factories = {},
}: {
  children: ReactNode;
  /** Each network's market factory, whose margin token every page names. */
  factories?: Partial<Record<NetworkKey, Address | null>>;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 2, refetchOnWindowFocus: true, staleTime: 2_000 },
        },
      }),
  );

  useEffect(() => {
    // A visitor who connected a browser wallet here before gets it back once the page is
    // interactive. Everyone else loads the wallet code when they first open the wallet menu. With
    // Privy, PrivyGate restores an earlier login.
    if (!PRIVY_APP_ID && connectedBefore()) startWallet();
  }, []);

  const deployed = Object.values(factories).some(Boolean);
  return (
    <QueryClientProvider client={queryClient}>
      {deployed && <MarginTokenReader factories={factories} />}
      {PRIVY_APP_ID && <PrivyGate appId={PRIVY_APP_ID} />}
      {children}
    </QueryClientProvider>
  );
}
