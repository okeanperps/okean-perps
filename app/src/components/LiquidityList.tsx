import { AppLink as Link } from "@/components/AppLink";
import type { AccountLiquidity } from "@/lib/account";
import { formatDuration, formatShares, formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import { requestStatus, type WithdrawalRequest } from "@/lib/vault";
import { TierPill } from "./MarketPills";
import styles from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

export function requestText(request: WithdrawalRequest, now: bigint): string {
  const shares = `${formatShares(request.shares)} shares`;
  switch (requestStatus(request, now)) {
    case "cooling":
      return `${shares} open for withdrawal at ${formatUtc(request.availableAt)}, in ${formatDuration(request.availableAt - now)}.`;
    case "open":
      return `${shares} can be withdrawn now, until ${formatUtc(request.closesAt)}.`;
    case "expired":
      return `The request for ${shares} expired at ${formatUtc(request.closesAt)}. Request again to withdraw.`;
  }
}

export function LiquidityList({
  liquidity,
  now,
}: {
  liquidity: readonly AccountLiquidity[];
  /** Unix seconds, UTC. */
  now: bigint;
}) {
  const m = useMarginSymbol();
  return (
    <ul className={styles.list}>
      {liquidity.map((lp) => {
        const name = lp.market.symbol ?? shortAddress(lp.market.token);
        return (
          <li key={lp.market.address} className={styles.card}>
            <div className={styles.cardHead}>
              <h3>{name} vault</h3>
              <TierPill tier={lp.market.tier} />
            </div>
            <dl className={styles.stats}>
              <div>
                <dt>Shares</dt>
                <dd>{formatShares(lp.shares)}</dd>
              </div>
              <div>
                <dt>Value at withdrawal price</dt>
                <dd>
                  {formatUsdc(lp.value)} {m}
                </dd>
              </div>
            </dl>
            {lp.request && <p className={styles.hint}>{requestText(lp.request, now)}</p>}
            {lp.writtenOff && (
              <p className={styles.hint}>
                These shares were written off when the vault&rsquo;s liquidity fell to zero, so they
                read as zero.
              </p>
            )}
            <p>
              <Link href={`/vault/?market=${lp.market.address}`}>Open the {name} vault</Link>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
