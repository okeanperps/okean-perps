"use client";

import type { Address } from "viem";
import { useMarketTrades } from "@/hooks/useIndexer";
import { formatPrice, formatSize, formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

/** The market's latest fills from the indexer; a notice instead while it is down. */
export function RecentTrades({ market }: { market: Address }) {
  const m = useMarginSymbol();
  const trades = useMarketTrades(market);
  return (
    <section aria-labelledby="trades-title" className={styles.panel}>
      <h2 id="trades-title">Latest trades</h2>
      {trades.unavailable ? (
        <p className={ui.empty}>
          {trades.configured
            ? "Trade history comes from the indexer, which is unavailable right now."
            : "Trade history is not on the site yet."}{" "}
          Orders, closing and margin on this page read the chain and work as normal.
        </p>
      ) : trades.isPending || !trades.data ? (
        <p className={ui.hint} role="status">
          Loading trades&hellip;
        </p>
      ) : trades.data.trades.length === 0 ? (
        <p className={ui.empty}>No trades in this market yet.</p>
      ) : (
        <div className={ui.historyWrap}>
          <table className={ui.history}>
            <caption className={ui.visuallyHidden}>Latest trades, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Time (UTC)</th>
                <th scope="col">Side</th>
                <th scope="col">Size</th>
                <th scope="col">Price</th>
                <th scope="col">Notional ({m})</th>
                <th scope="col">Account</th>
              </tr>
            </thead>
            <tbody>
              {trades.data.trades.map((t) => {
                const delta = BigInt(t.sizeDelta);
                return (
                  <tr key={`${t.block}-${t.logIndex}`}>
                    <td className="num">{formatUtc(t.time)}</td>
                    <td className={delta > 0n ? ui.long : ui.short}>
                      {delta > 0n ? "Buy" : "Sell"}
                      {t.kind === "liquidation" ? ", liquidation" : ""}
                    </td>
                    <td className="num">{formatSize(delta < 0n ? -delta : delta)}</td>
                    <td className="num">{formatPrice(BigInt(t.fillPrice))}</td>
                    <td className="num">{formatUsdc(BigInt(t.notional))}</td>
                    <td className="num">{shortAddress(t.account)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
