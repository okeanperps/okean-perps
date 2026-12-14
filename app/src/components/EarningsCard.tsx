"use client";

import type { Address } from "viem";
import { useMarketEarnings } from "@/hooks/useEarnings";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { DOCS_TERMS, percent } from "@/lib/docsTerms";
import { formatUsdc } from "@/lib/format";
import type { EarningsFigures } from "@/lib/indexer";
import { FiguresPill } from "./FiguresPill";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";

const amount = (units: string) => formatUsdc(BigInt(units));

/** All trading fees a market took: the four parts of every fee. */
export function totalFees(
  f: Pick<EarningsFigures, "toVault" | "toInsurance" | "toTreasury" | "toCreator">,
) {
  return BigInt(f.toVault) + BigInt(f.toInsurance) + BigInt(f.toTreasury) + BigInt(f.toCreator);
}

/** The creator's and the vault's share of fees, in the margin token. */
export function EarningsStats({ figures, margin }: { figures: EarningsFigures; margin: string }) {
  return (
    <dl className={ui.stats}>
      <div>
        <dt>Creator earned ({margin})</dt>
        <dd>{amount(figures.toCreator)}</dd>
      </div>
      <div>
        <dt>Claimed</dt>
        <dd>{amount(figures.creatorClaimed)}</dd>
      </div>
      <div>
        <dt>Unclaimed</dt>
        <dd>{amount(figures.creatorUnclaimed)}</dd>
      </div>
      <div>
        <dt>Vault earned ({margin})</dt>
        <dd>{amount(figures.toVault)}</dd>
      </div>
      <div>
        <dt>Creator, last 24 h</dt>
        <dd>{amount(figures.last24h.toCreator)}</dd>
      </div>
      <div>
        <dt>Vault, last 24 h</dt>
        <dd>{amount(figures.last24h.toVault)}</dd>
      </div>
    </dl>
  );
}

/** A market's fee earnings on its page, from the indexer; a line instead without one. */
export function MarketEarningsCard({ market }: { market: Address }) {
  const earnings = useMarketEarnings(market);
  const margin = useMarginSymbol();
  const split = DOCS_TERMS.feeSplitBps;
  return (
    <section aria-labelledby="earnings-title" className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 id="earnings-title">Earnings</h2>
        <FiguresPill />
      </div>
      {earnings.unavailable ? (
        <p className={ui.empty}>
          {earnings.configured
            ? "Earnings come from the indexer, which is unavailable right now."
            : "Earnings are not available yet."}
        </p>
      ) : earnings.isPending || !earnings.data ? (
        <p className={ui.hint} role="status">
          Reading earnings&hellip;
        </p>
      ) : (
        <>
          <EarningsStats figures={earnings.data} margin={margin} />
          <p className={ui.hint}>
            The creator earns {percent(split.creator)} of this market&rsquo;s trading fees and the
            vault {percent(split.vault)}.
          </p>
        </>
      )}
    </section>
  );
}
