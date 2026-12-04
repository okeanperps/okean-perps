import type { Metadata } from "next";
import { Suspense } from "react";
import { RiskNotice } from "@/components/RiskNotice";
import { TradeView } from "@/components/TradeView";
import { factoryAddress } from "@/lib/contracts";

export const metadata: Metadata = {
  title: "Trade",
  description:
    "Trade an Okean Perps market long or short with USDC margin, with the fill, fees and liquidation price shown before you sign.",
};

export default function TradePage() {
  return (
    <>
      <RiskNotice />
      {/* The market to show comes from the link, which a static page reads in the browser. */}
      <Suspense fallback={<p role="status">Loading the market&hellip;</p>}>
        <TradeView factory={factoryAddress} />
      </Suspense>
    </>
  );
}
