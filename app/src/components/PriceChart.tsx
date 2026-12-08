"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useCandles, usePriceUpdates } from "@/hooks/useIndexer";
import { formatPrice } from "@/lib/format";
import type { CandleInterval } from "@/lib/indexer";
import { CandleChart } from "./CandleChart";
import { LineChart } from "./LineChart";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";
import { ChainLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const INTERVALS: ReadonlyArray<{ key: CandleInterval; label: string }> = [
  { key: "5m", label: "5 m" },
  { key: "15m", label: "15 m" },
  { key: "1h", label: "1 h" },
  { key: "4h", label: "4 h" },
  { key: "1d", label: "1 d" },
];

/**
 * The market's price: candles from the indexer, or, while it is down, a line of the accepted
 * price updates read from the adapter's own events.
 */
export function PriceChart({ market, adapter }: { market: Address; adapter: Address }) {
  const m = useMarginSymbol();
  const [interval, setRange] = useState<CandleInterval>("1h");
  const candles = useCandles(market, interval);
  const updates = usePriceUpdates(adapter, candles.unavailable);

  return (
    <section aria-labelledby="chart-title" className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 id="chart-title">Price</h2>
        {!candles.unavailable && (
          <div className={styles.range} role="group" aria-label="Candle size">
            {INTERVALS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className={ui.buttonQuiet}
                aria-pressed={interval === key}
                onClick={() => setRange(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {!candles.unavailable ? (
        candles.isPending || !candles.data ? (
          <p className={ui.hint} role="status">
            Loading candles&hellip;
          </p>
        ) : candles.data.candles.length === 0 ? (
          <p className={ui.empty}>No accepted prices yet in this range.</p>
        ) : (
          <CandleChart title={`Mark price (${m} per token)`} candles={candles.data.candles} />
        )
      ) : (
        <>
          <p className={ui.hint}>
            {candles.configured
              ? "Candles come from the indexer, which is unavailable right now."
              : "Candles are not on the site yet."}{" "}
            Below are this market&rsquo;s latest accepted price updates, read from the chain.
          </p>
          {updates.isPending ? (
            <p className={ui.hint} role="status">
              Reading price updates from <ChainLabel />
              &hellip;
            </p>
          ) : updates.isError ? (
            <p className={ui.empty}>The chain did not return price updates just now.</p>
          ) : updates.data.length < 2 ? (
            <p className={ui.empty}>Too few price updates in the latest blocks to draw a line.</p>
          ) : (
            <LineChart
              title={`Accepted price (${m} per token)`}
              points={updates.data.map((p) => ({ time: p.time, value: p.price }))}
              decimals={18}
              format={formatPrice}
            />
          )}
        </>
      )}
    </section>
  );
}
