import type { Metadata } from "next";
import { Suspense } from "react";
import { PortfolioView } from "@/components/PortfolioView";
import { deployments } from "@/lib/contracts";

export const metadata: Metadata = {
  title: "Portfolio",
  description: "Positions, margin, vault shares and history for any account on Okean Perps.",
};

export default function PortfolioPage() {
  return (
    // The account to show comes from the link, which a static page reads in the browser.
    <Suspense fallback={<p role="status">Loading the portfolio&hellip;</p>}>
      <PortfolioView factory={deployments.contracts.MarketFactory} />
    </Suspense>
  );
}
