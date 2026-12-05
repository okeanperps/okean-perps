import {
  formatBps,
  formatDuration,
  formatFixed,
  formatPrice,
  formatUsdc,
  formatUtc,
} from "@/lib/format";
import { notionalUsdc } from "@/lib/markets";
import type { TradeMarket } from "@/lib/trade";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const WAD = 10n ** 18n;

/** Funding per hour as a percentage, with who pays. */
export function describeFunding(rate: bigint): string {
  if (rate === 0n) return "0.0000% per hour, balanced";
  const abs = rate < 0n ? -rate : rate;
  return `${formatFixed(abs, 16, 4)}% per hour, ${rate > 0n ? "longs pay" : "shorts pay"}`;
}

function leverage(bps: bigint) {
  return `${(Number(bps) / 10_000).toFixed(1)}x`;
}

/** The market's live figures, all read from the chain. */
export function MarketStats({ market, now }: { market: TradeMarket; now: bigint }) {
  const m = useMarginSymbol();
  const age = now > market.priceTime ? now - market.priceTime : 0n;
  return (
    <dl className={ui.stats}>
      <div>
        <dt>Mark price</dt>
        <dd>{formatPrice(market.price)}</dd>
      </div>
      <div>
        <dt>Entry reference</dt>
        <dd>{market.reference === null ? "Not readable now" : formatPrice(market.reference)}</dd>
      </div>
      <div>
        <dt>Price updated</dt>
        <dd title={formatUtc(market.priceTime)}>
          {age === 0n ? "Just now" : `${formatDuration(age)} ago`}
        </dd>
      </div>
      <div>
        <dt>Most one update may move</dt>
        <dd>{formatBps(market.moveCapBps)}</dd>
      </div>
      <div>
        <dt>Funding</dt>
        <dd>{describeFunding(market.fundingRate)}</dd>
      </div>
      <div>
        <dt>Max leverage, long / short</dt>
        <dd>
          {leverage(market.maxLeverageBps.long)} / {leverage(market.maxLeverageBps.short)}
        </dd>
      </div>
      <div>
        <dt>Open interest, long</dt>
        <dd>
          {formatUsdc(notionalUsdc(market.longSize, market.price))} {m}
        </dd>
      </div>
      <div>
        <dt>Open interest, short</dt>
        <dd>
          {formatUsdc(notionalUsdc(market.shortSize, market.price))} {m}
        </dd>
      </div>
      <div>
        <dt>Cap per side</dt>
        <dd>
          {market.openInterestCap === 0n
            ? "Not readable now"
            : `${formatUsdc(market.openInterestCap)} ${m}`}
        </dd>
      </div>
      <div>
        <dt>Skew cap</dt>
        <dd>
          {formatUsdc(market.skewCap)} {m}
        </dd>
      </div>
      <div>
        <dt>Maintenance margin</dt>
        <dd>{formatBps(market.params.maintenanceMarginBps)}</dd>
      </div>
      {market.haircutRatio < WAD && (
        <div>
          <dt>Winners paid now</dt>
          <dd>{formatFixed(market.haircutRatio, 16, 2)}%</dd>
        </div>
      )}
    </dl>
  );
}
