"use client";

import { useId, useMemo, useState } from "react";
import type { Address } from "viem";
import { useChainMarkets, useIndexedMarkets } from "@/hooks/useMarkets";
import { arrangeMarkets, joinIndexed, replacedCount, type MarketSort } from "@/lib/marketView";
import { LaunchablePoolsSlot } from "./LaunchablePoolsSlot";
import { MarketsPreview } from "./MarketsPreview";
import { MarketsTable } from "./MarketsTable";
import styles from "./MarketsSection.module.css";
import { ChainLabel } from "@/components/NetworkName";

export function MarketsSection({ factory }: { factory: Address | null }) {
  if (factory === null) return <MarketsPreview />;
  return <LiveMarkets factory={factory} />;
}

function LiveMarkets({ factory }: { factory: Address }) {
  const chain = useChainMarkets(factory);
  const indexer = useIndexedMarkets();
  const [sort, setSort] = useState<MarketSort>("openInterest");
  const [showReplaced, setShowReplaced] = useState(false);
  const sortId = useId();

  const views = useMemo(
    () => joinIndexed(chain.data ?? [], indexer.byAddress),
    [chain.data, indexer.byAddress],
  );
  // Volume comes from the indexer, so without it the list falls back to open interest.
  const effectiveSort: MarketSort =
    sort === "volume" && indexer.unavailable ? "openInterest" : sort;
  const arranged = useMemo(
    () => arrangeMarkets(views, effectiveSort, showReplaced),
    [views, effectiveSort, showReplaced],
  );
  const replaced = replacedCount(views);
  const live = chain.data?.filter((m) => m.ok && m.active).length;

  return (
    <>
      <section aria-labelledby="markets-title" className={styles.section}>
        <div className={styles.head}>
          <h2 id="markets-title">Markets</h2>
          {views.length > 0 && (
            <div className={styles.controls}>
              <label htmlFor={sortId}>Sort by</label>
              <select
                id={sortId}
                value={effectiveSort}
                onChange={(e) => setSort(e.target.value as MarketSort)}
              >
                <option value="openInterest">Open interest</option>
                <option value="volume" disabled={indexer.unavailable}>
                  Volume 24 h
                </option>
                <option value="newest">Newest</option>
              </select>
              {replaced > 0 && (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={showReplaced}
                    onChange={(e) => setShowReplaced(e.target.checked)}
                  />
                  Show replaced markets ({replaced})
                </label>
              )}
            </div>
          )}
        </div>

        {chain.isPending ? (
          <p className={styles.panel} role="status">
            Reading markets from <ChainLabel />
            &hellip;
          </p>
        ) : chain.isError && !chain.data ? (
          <div className={styles.panel} role="alert">
            <p>
              <ChainLabel /> did not answer. The list loads as soon as it does.
            </p>
            <button type="button" className={styles.retry} onClick={() => void chain.refetch()}>
              Try again
            </button>
          </div>
        ) : views.length === 0 ? (
          <p className={styles.panel}>
            No markets yet. A market shows here as soon as someone launches one.
          </p>
        ) : (
          <>
            <MarketsTable views={arranged} indexerUnavailable={indexer.unavailable} />
            <div className={styles.notes} aria-live="polite">
              {chain.isError && (
                <p>
                  Showing the last update: <ChainLabel /> did not answer the latest refresh.
                </p>
              )}
              {indexer.unavailable ? (
                <p>
                  {indexer.configured
                    ? "24 h change and volume come from the indexer, which is unavailable right now."
                    : "24 h change and volume are not on the site yet."}{" "}
                  Everything else is read live from <ChainLabel />.
                </p>
              ) : (
                <p>
                  Prices, open interest and capital are read live from <ChainLabel />.
                </p>
              )}
            </div>
          </>
        )}
      </section>
      <LaunchablePoolsSlot factory={factory} liveMarkets={live} />
    </>
  );
}
