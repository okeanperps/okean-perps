import type { Metadata } from "next";
import { TestTokensView } from "@/components/TestTokensView";
import { notFound } from "next/navigation";
import { deployments } from "@/lib/contracts";
import { HAS_TEST_TOOLS } from "@/lib/network";

export const metadata: Metadata = {
  title: "Test tokens",
  description: "Claim test USDC on Elysium testnet and launch a test token with its pool.",
};

export default function TestTokensPage() {
  // Test tools exist on testnet only; a mainnet build has no such page.
  if (!HAS_TEST_TOOLS) notFound();
  return (
    <TestTokensView
      usdc={deployments?.contracts.TestUSDC ?? null}
      launcher={deployments?.contracts.TestTokenLauncher ?? null}
    />
  );
}
