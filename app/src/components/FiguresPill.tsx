"use client";

import { useNetwork } from "@/hooks/useNetwork";
import { Pill } from "./Pill";

/**
 * Marks figures read on a test network: "Testnet figures", or "Demo figures" on a demo network,
 * whose pages say demo rather than testnet. Nothing on mainnet.
 */
export function FiguresPill() {
  const network = useNetwork();
  if (network.IS_DEMO) return <Pill>Demo figures</Pill>;
  if (network.IS_TESTNET) return <Pill>Testnet figures</Pill>;
  return null;
}
