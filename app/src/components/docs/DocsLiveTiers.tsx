"use client";

import type { Address } from "viem";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useTierParams } from "@/hooks/useTrade";
import { formatDuration } from "@/lib/format";
import { percent, usdc } from "@/lib/docsTerms";
import { TIER_ORDER, type TierParams } from "@/lib/trade";
import ui from "../ui.module.css";
import { TiersLoading } from "./DocsTiersLoading";

const TIER_NAME = { guarded: "Guarded", standard: "Standard" } as const;

/** Every preset number, as `MarketFactory.tierParams` reports it. None is typed into the app. */
const ROWS: ReadonlyArray<[string, (p: TierParams, stable: string) => string]> = [
  ["Largest leverage", (p) => `${p.maxLeverage}x`],
  ["Maintenance margin", (p) => percent(p.maintenanceMarginBps)],
  ["Liquidation target", (p) => percent(p.liquidationTargetBps)],
  ["Skew cap, share of the vault", (p) => percent(p.skewCapRatioBps)],
  ["Funding at the skew cap, per hour", (p) => percent(p.maxFundingBpsPerHour)],
  ["Skew fee at the skew cap", (p) => percent(p.maxSkewFeeBps)],
  ["Largest price step per update", (p) => percent(p.moveCapBps)],
  ["Creator stake, at least", (p, stable) => usdc(p.minCreatorStake, stable)],
  ["Pool watched before launch", (p) => formatDuration(p.minPoolAge)],
  ["Cost to move the pool 2%, at least", (p, stable) => usdc(p.minMoveCost, stable)],
  ["Open-interest cap, share of that cost", (p) => percent(p.openInterestShareBps)],
];

export function LiveTierTable({ factory }: { factory: Address }) {
  const params = useTierParams(factory);
  const stable = useMarginSymbol();
  if (params.isPending) {
    return <TiersLoading />;
  }
  if (params.isError) {
    return (
      <div className={ui.empty} role="alert">
        <p>The market factory did not answer. The tiers load as soon as it does.</p>
        <button type="button" className={ui.buttonQuiet} onClick={() => void params.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className={ui.historyWrap}>
      <table className={ui.history}>
        <caption className={ui.visuallyHidden}>The two tiers, read from the market factory</caption>
        <thead>
          <tr>
            <th scope="col">Setting</th>
            {TIER_ORDER.map((t) => (
              <th key={t} scope="col">
                {TIER_NAME[t]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {TIER_ORDER.map((t) => (
                <td key={t} className="num">
                  {value(params.data[t], stable)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
