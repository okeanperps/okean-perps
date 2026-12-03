import type { AccountLiquidity } from "@/lib/account";
import { formatDuration, formatFixed, formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import { TierPill } from "./MarketPills";
import styles from "./ui.module.css";

/** Vault shares are 18-decimal amounts, shown to 4 places. */
function formatShares(shares: bigint) {
  return formatFixed(shares, 18, 4);
}

function requestText(request: NonNullable<AccountLiquidity["request"]>, now: bigint): string {
  const shares = `${formatShares(request.shares)} shares`;
  if (now < request.availableAt) {
    return `${shares} open for withdrawal at ${formatUtc(request.availableAt)}, in ${formatDuration(request.availableAt - now)}.`;
  }
  if (now < request.closesAt) {
    return `${shares} can be withdrawn now, until ${formatUtc(request.closesAt)}.`;
  }
  return `The request for ${shares} expired at ${formatUtc(request.closesAt)}. Request again to withdraw.`;
}

export function LiquidityList({
  liquidity,
  now,
}: {
  liquidity: readonly AccountLiquidity[];
  /** Unix seconds, UTC. */
  now: bigint;
}) {
  return (
    <ul className={styles.list}>
      {liquidity.map((lp) => (
        <li key={lp.market.address} className={styles.card}>
          <div className={styles.cardHead}>
            <h3>{lp.market.symbol ?? shortAddress(lp.market.token)} vault</h3>
            <TierPill tier={lp.market.tier} />
          </div>
          <dl className={styles.stats}>
            <div>
              <dt>Shares</dt>
              <dd>{formatShares(lp.shares)}</dd>
            </div>
            <div>
              <dt>Value at withdrawal price</dt>
              <dd>{formatUsdc(lp.value)} USDC</dd>
            </div>
          </dl>
          {lp.request && <p className={styles.hint}>{requestText(lp.request, now)}</p>}
        </li>
      ))}
    </ul>
  );
}
