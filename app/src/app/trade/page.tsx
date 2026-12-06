import type { Metadata } from "next";
import { MovedToMarkets } from "@/components/MovedToMarkets";

// The trade page is now the markets page. Old links keep working: this page sends the visitor on
// with the same query, so `/trade/?market=0x…` opens that market at `/markets/?market=0x…`.
export const metadata: Metadata = {
  title: "Markets",
  robots: { index: false },
  alternates: { canonical: "/markets/" },
};

export default function TradeAlias() {
  return <MovedToMarkets />;
}
