import type { Metadata } from "next";
import { TestTokensView } from "@/components/TestTokensView";
import { notFound } from "next/navigation";
import { deploymentsByNetwork } from "@/lib/contracts";
import { DEFAULT_NETWORK, HAS_TEST_TOOLS } from "@/lib/network";

export const metadata: Metadata = {
  title: "Test tokens",
  description: "Claim test USDC on Elysium testnet and launch a test token with its pool.",
};

export default function TestTokensPage() {
  // Test tools exist on testnet only; a mainnet build has no such page.
  if (!HAS_TEST_TOOLS) notFound();
  // Test tools are on the testnet, a build's only network.
  const deployments = deploymentsByNetwork[DEFAULT_NETWORK] ?? null;
  return (
    <TestTokensView
      usdc={deployments?.contracts.TestUSDC ?? null}
      launcher={deployments?.contracts.TestTokenLauncher ?? null}
    />
  );
}
