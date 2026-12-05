"use client";

import { Fragment, type ReactNode } from "react";
import { useNetwork } from "@/hooks/useNetwork";
import type { NetworkKey } from "@/lib/network";

/**
 * Shows the selected network's version of a page part. The server renders one version per network
 * (see perNetwork); switching networks swaps in the other one with fresh state.
 */
export function ByNetwork({ views }: { views: Partial<Record<NetworkKey, ReactNode>> }) {
  const { KEY } = useNetwork();
  return <Fragment key={KEY}>{views[KEY] ?? null}</Fragment>;
}
