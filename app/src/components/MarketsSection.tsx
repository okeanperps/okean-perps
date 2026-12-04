"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useId, useMemo, useState } from "react";
import type { Address } from "viem";
import { useChainMarkets, useIndexedMarkets } from "@/hooks/useMarkets";
import { arrangeMarkets, joinIndexed, replacedCount, type MarketSort } from "@/lib/marketView";
import { MarketsTable } from "./MarketsTable";
import styles from "./MarketsSection.module.css";
import { CHAIN_LABEL, DEPLOYMENT_LABEL, HAS_TEST_TOOLS } from "@/lib/network";

export function MarketsSection({ factory }: { factory: Address | null }) {
  if (factory === null) {
    return (
      <section aria-labelledby="markets-title" className={styles.section}>
        <div className={styles.head}>
          <h2 id="markets-title">Markets</h2>
        </div>
        <div className={styles.preview}>
          <p className={styles.previewTitle}>Markets open when {DEPLOYMENT_LABEL} goes live.</p>
          <p>
            Each market launched then shows here with its live price, open interest, skew, vault and
            insurance.
            {HAS_TEST_TOOLS &&
              " Test USDC and a one-click test token will be ready on the test tokens page."}
          </p>
          {HAS_TEST_TOOLS && (
            <Link href="/test-tokens/" className={styles.previewButton}>
              Get test tokens
            </Link>
          )}
        </div>
      </section>
    );
  }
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

  return (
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
          Reading markets from {CHAIN_LABEL}&hellip;
        </p>
      ) : chain.isError && !chain.data ? (
        <div className={styles.panel} role="alert">
          <p>{CHAIN_LABEL} did not answer. The list loads as soon as it does.</p>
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
              <p>Showing the last update: {CHAIN_LABEL} did not answer the latest refresh.</p>
            )}
            {indexer.unavailable ? (
              <p>
                24 h change and volume come from the indexer, which is unavailable right now.
                Everything else is read live from {CHAIN_LABEL}.
              </p>
            ) : (
              <p>Prices, open interest and capital are read live from {CHAIN_LABEL}.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
