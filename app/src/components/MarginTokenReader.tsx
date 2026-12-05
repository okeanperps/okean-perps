"use client";

import { useQueries } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Address } from "viem";
import { clientFor } from "@/lib/client";
import { setMarginToken } from "@/lib/marginToken";
import { readMarginToken } from "@/lib/marginTokenRead";
import type { NetworkKey } from "@/lib/network";

/**
 * Reads each deployed network's margin token from its market factory, once per page, and shares
 * it with every part of the page that names it.
 */
export function MarginTokenReader({
  factories,
}: {
  factories: Partial<Record<NetworkKey, Address | null>>;
}) {
  const live = Object.entries(factories).filter((entry): entry is [NetworkKey, Address] =>
    Boolean(entry[1]),
  );
  const results = useQueries({
    queries: live.map(([network, factory]) => ({
      queryKey: ["chain", network, "marginToken", factory],
      queryFn: () => readMarginToken(clientFor(network), factory),
      staleTime: Infinity,
    })),
  });

  useEffect(() => {
    results.forEach((result, i) => {
      if (result.data) setMarginToken(live[i]![0], result.data);
    });
  });

  return null;
}
