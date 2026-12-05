"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { connectedBefore } from "@/lib/walletLoader";
import { startWallet } from "@/hooks/useWallet";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 2, refetchOnWindowFocus: true, staleTime: 2_000 },
        },
      }),
  );

  useEffect(() => {
    // A visitor who connected a wallet here before gets it back once the page is interactive.
    // Everyone else loads the wallet code when they first open the wallet menu.
    if (connectedBefore()) startWallet();
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
