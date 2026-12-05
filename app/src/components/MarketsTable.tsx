import {
  formatBps,
  formatPrice,
  formatSignedPercent,
  formatUsdc,
  shortAddress,
} from "@/lib/format";
import type { MarketView } from "@/lib/marketView";
import { capUseBps } from "@/lib/markets";
import { Pill } from "./Pill";
import { PriceStatusPill, TierPill } from "./MarketPills";
import { WindDownPill } from "./WindDown";
import styles from "./MarketsTable.module.css";
import { ChainLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const NOT_INDEXED = "n/a";

function IndexedFigure({ value, unavailable }: { value: string | null; unavailable: boolean }) {
  if (value !== null) return <span className="num">{value}</span>;
  return (
    <span className={`num ${styles.muted}`} title={unavailable ? "Indexer unavailable" : undefined}>
      {NOT_INDEXED}
    </span>
  );
}

function CapMeter({ bps }: { bps: bigint | null }) {
  if (bps === null) {
    return <span className={`num ${styles.muted}`}>Cap not readable</span>;
  }
  const clamped = bps > 10_000n ? 10_000 : Number(bps);
  return (
    <span className={styles.meterCell}>
      <span
        className={styles.meter}
        role="meter"
        aria-label="Open-interest cap used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped / 100}
      >
        <span style={{ width: `${clamped / 100}%` }} />
      </span>
      <span className="num">{formatBps(bps)}</span>
    </span>
  );
}

export function MarketsTable({
  views,
  indexerUnavailable,
}: {
  views: readonly MarketView[];
  indexerUnavailable: boolean;
}) {
  const m = useMarginSymbol();
  return (
    <table className={styles.table}>
      <caption className={styles.visuallyHidden}>
        Markets on <ChainLabel />, with prices and amounts in {m}
      </caption>
      <thead>
        <tr>
          <th scope="col">Market</th>
          <th scope="col">Price</th>
          <th scope="col">24 h</th>
          <th scope="col">Open interest</th>
          <th scope="col">Skew</th>
          <th scope="col">Vault</th>
          <th scope="col">Insurance</th>
          <th scope="col">Cap used</th>
          <th scope="col">Volume 24 h</th>
        </tr>
      </thead>
      <tbody>
        {views.map(({ row, indexed }) => {
          if (!row.ok) {
            return (
              <tr key={row.address} className={styles.row}>
                <th scope="row" className={styles.market}>
                  <span className="num">{shortAddress(row.address)}</span>
                </th>
                <td colSpan={8} className={styles.muted}>
                  This market could not be read just now. It will show again on the next refresh.
                </td>
              </tr>
            );
          }
          const stats = indexed?.stats ?? null;
          const change = stats?.priceChange24h;
          return (
            <tr key={row.address} className={styles.row}>
              <th scope="row" className={styles.market}>
                <span className={styles.symbol}>{row.symbol ?? shortAddress(row.token)}</span>
                <span className={styles.pills}>
                  <TierPill tier={row.tier} />
                  <PriceStatusPill status={row.priceStatus} />
                  {!row.active && <Pill>Replaced</Pill>}
                  {row.windDownOpensAt !== null && <WindDownPill />}
                </span>
              </th>
              <td data-label="Price">
                <span className="num">{formatPrice(row.price)}</span>
              </td>
              <td data-label="24 h">
                <IndexedFigure
                  value={
                    change === undefined || change === null
                      ? null
                      : formatSignedPercent(BigInt(change))
                  }
                  unavailable={indexerUnavailable}
                />
              </td>
              <td data-label="Open interest">
                <span className={styles.sides}>
                  <span className={styles.long}>
                    Long <span className="num">{formatUsdc(row.longOpenInterest)}</span>
                  </span>
                  <span className={styles.short}>
                    Short <span className="num">{formatUsdc(row.shortOpenInterest)}</span>
                  </span>
                </span>
              </td>
              <td data-label="Skew">
                {row.skewSide === null ? (
                  <span className={styles.muted}>Balanced</span>
                ) : (
                  <span className={row.skewSide === "long" ? styles.long : styles.short}>
                    {row.skewSide === "long" ? "Long" : "Short"}{" "}
                    <span className="num">{formatUsdc(row.skewNotional)}</span>
                  </span>
                )}
              </td>
              <td data-label="Vault">
                <span className="num">{formatUsdc(row.vaultSize)}</span>
              </td>
              <td data-label="Insurance">
                <span className="num">{formatUsdc(row.insurance)}</span>
              </td>
              <td data-label="Cap used">
                <CapMeter bps={capUseBps(row)} />
              </td>
              <td data-label="Volume 24 h">
                <IndexedFigure
                  value={stats ? formatUsdc(BigInt(stats.volume24h)) : null}
                  unavailable={indexerUnavailable}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
