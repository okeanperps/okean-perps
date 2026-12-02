"use client";

import { reconnect } from "@wagmi/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { wagmiConfig } from "@/lib/wallet";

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
    // Restores a wallet connected on an earlier visit, after the static page has hydrated.
    void reconnect(wagmiConfig);
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
