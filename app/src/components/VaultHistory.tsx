"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useVaultHistory, VAULT_RANGES } from "@/hooks/useVault";
import { formatFixed, formatUsdc } from "@/lib/format";
import type { VaultInterval, VaultPoint } from "@/lib/indexer";
import { LineChart, type ChartPoint } from "./LineChart";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

function series(points: readonly VaultPoint[], key: "shareValue" | "insurance"): ChartPoint[] {
  const out: ChartPoint[] = [];
  for (const p of points) {
    try {
      out.push({ time: p.time, value: BigInt(p[key]) });
    } catch {
      // A malformed figure is left out rather than drawn as zero.
    }
  }
  return out;
}

/**
 * Share value and insurance over time, from the indexer. The vault's live figures above come
 * from the chain, so while the indexer is down this section is left out.
 */
export function VaultHistory({ market }: { market: Address }) {
  const m = useMarginSymbol();
  const [interval, setRange] = useState<VaultInterval>("1h");
  const history = useVaultHistory(market, interval);
  if (history.unavailable) return null;

  const points = history.data?.points ?? [];
  const shareValue = series(points, "shareValue");
  const insurance = series(points, "insurance");

  return (
    <section aria-labelledby="vault-history-title" className={styles.section}>
      <div className={styles.historyHead}>
        <h2 id="vault-history-title">History</h2>
        <div className={styles.range} role="group" aria-label="Time range">
          {(Object.keys(VAULT_RANGES) as VaultInterval[]).map((key) => (
            <button
              key={key}
              type="button"
              className={ui.buttonQuiet}
              aria-pressed={interval === key}
              onClick={() => setRange(key)}
            >
              {VAULT_RANGES[key].label}
            </button>
          ))}
        </div>
      </div>
      {history.isPending ? (
        <p className={ui.hint} role="status">
          Loading history&hellip;
        </p>
      ) : points.length < 2 ? (
        <p className={ui.empty}>Not enough snapshots yet to draw this vault&rsquo;s history.</p>
      ) : (
        <div className={styles.charts}>
          <LineChart
            title={`Share value (${m} per share)`}
            points={shareValue}
            decimals={18}
            format={(v) => formatFixed(v, 18, 4)}
          />
          <LineChart
            title={`Insurance (${m})`}
            points={insurance}
            decimals={6}
            format={formatUsdc}
          />
        </div>
      )}
    </section>
  );
}
