import type { Metadata } from "next";
import { DocsView } from "@/components/docs/DocsView";
import { deployments, factoryAddress } from "@/lib/contracts";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "How Okean Perps works: pricing, trading, liquidations, vaults, launching a market, the two tiers, wind-down, contract addresses and risks.",
};

export default function DocsPage() {
  return <DocsView factory={factoryAddress} deployments={deployments} />;
}
