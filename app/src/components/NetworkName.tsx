"use client";

import { useNetwork } from "@/hooks/useNetwork";

/** The selected network's chain, as copy names it, e.g. "Robinhood Chain". */
export function ChainLabel() {
  return <>{useNetwork().CHAIN_LABEL}</>;
}

/** The deployment pages wait for on the selected network, e.g. "the testnet deployment". */
export function DeploymentLabel() {
  return <>{useNetwork().DEPLOYMENT_LABEL}</>;
}

/** The selected network's chain family, e.g. "Elysium" on Elysium testnet. */
export function ChainFamily() {
  return <>{useNetwork().FAMILY}</>;
}

/** The selected network's gas coin, e.g. "ETH". */
export function GasToken() {
  return <>{useNetwork().GAS_TOKEN.symbol}</>;
}
