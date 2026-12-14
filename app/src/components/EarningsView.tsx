"use client";

import type { Address } from "viem";
import { useMarketSymbols } from "@/hooks/useActivity";
import { useEarnings } from "@/hooks/useEarnings";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import { formatUsdc } from "@/lib/format";
import { ChainLabel } from "./NetworkName";
import { EarningsStats, totalFees } from "./EarningsCard";
import { EarningsTable } from "./EarningsTable";
import { FiguresPill } from "./FiguresPill";
import styles from "./EarningsView.module.css";
import ui from "./ui.module.css";

/** The selected network's fee earnings: totals across markets, then each market. */
export function EarningsLive({ factory }: { factory: Address }) {
  const earnings = useEarnings();
  const names = useMarketSymbols(factory);
  const margin = useMarginSymbol();
  const network = useNetwork();

  if (earnings.unavailable) {
    return (
      <p className={ui.empty}>
        {earnings.configured
          ? "Earnings come from the indexer, which is unavailable right now."
          : "Earnings are not available yet."}
      </p>
    );
  }
  if (earnings.isPending || !earnings.data) {
    return (
      <p className={ui.empty} role="status">
        Reading earnings on <ChainLabel />
        &hellip;
      </p>
    );
  }
  const { totals, markets } = earnings.data;
  return (
    <>
      <section aria-labelledby="totals-title" className={ui.card}>
        <div className={styles.sectionHead}>
          <h2 id="totals-title">
            All markets on <ChainLabel />
          </h2>
          <FiguresPill />
        </div>
        <EarningsStats figures={totals} margin={margin} />
        <p className={ui.hint}>
          All trading fees: {formatUsdc(totalFees(totals))} {margin}.
        </p>
      </section>
      <section aria-labelledby="per-market-title" className={ui.section}>
        <div className={styles.sectionHead}>
          <h2 id="per-market-title">Per market</h2>
          <FiguresPill />
        </div>
        {markets.length === 0 ? (
          <p className={ui.empty}>No market has taken a trading fee yet.</p>
        ) : (
          <EarningsTable rows={markets} names={names} margin={margin} network={network.KEY} />
        )}
      </section>
    </>
  );
}
