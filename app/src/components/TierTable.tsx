"use client";

import type { Address } from "viem";
import { useTierParams } from "@/hooks/useTrade";
import { formatBps, formatDuration, formatUsdc } from "@/lib/format";
import { TIER_ORDER } from "@/lib/trade";
import { Pill } from "./Pill";
import { PreviewEmpty } from "./PreviewEmpty";
import ui from "./ui.module.css";
import { DeploymentLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const TIER_NAME = { guarded: "Guarded", standard: "Standard" } as const;

/** The preset tiers, read from the factory's `tierParams`; HyperCore pricing is shown as coming. */
export function TierTable({ factory }: { factory: Address | null }) {
  return (
    <section aria-labelledby="tiers-title" className={ui.section}>
      <h2 id="tiers-title">Tiers</h2>
      <p className={ui.hint}>
        A market launches on a preset tier, never with numbers of its own. These are read from the
        market factory.
      </p>
      {factory === null ? (
        <PreviewEmpty>
          Each tier&rsquo;s leverage, maintenance margin, creator stake, pool age, depth and price
          cap are read from the market factory once <DeploymentLabel /> goes live. There are two
          tiers, Guarded and Standard; HyperCore pricing is coming.
        </PreviewEmpty>
      ) : (
        <LiveTierTable factory={factory} />
      )}
    </section>
  );
}

function LiveTierTable({ factory }: { factory: Address }) {
  const m = useMarginSymbol();
  const params = useTierParams(factory);
  if (params.isPending) {
    return (
      <p className={ui.hint} role="status">
        Reading the tiers from the market factory&hellip;
      </p>
    );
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
  const rows: ReadonlyArray<[string, (t: (typeof TIER_ORDER)[number]) => string]> = [
    ["Largest leverage", (t) => `${params.data[t].maxLeverage}x`],
    ["Maintenance margin", (t) => formatBps(params.data[t].maintenanceMarginBps)],
    ["Creator stake, at least", (t) => `${formatUsdc(params.data[t].minCreatorStake)} ${m}`],
    ["Pool watched before launch", (t) => formatDuration(params.data[t].minPoolAge)],
    ["Cost to move the pool 2%, at least", (t) => `${formatUsdc(params.data[t].minMoveCost)} ${m}`],
    [
      "Open-interest cap, share of that cost",
      (t) => formatBps(params.data[t].openInterestShareBps),
    ],
    ["Skew cap, share of the vault", (t) => formatBps(params.data[t].skewCapRatioBps)],
    ["Largest price move per update", (t) => formatBps(params.data[t].moveCapBps)],
  ];
  return (
    <div className={ui.historyWrap}>
      <table className={ui.history}>
        <caption className={ui.visuallyHidden}>Preset tiers</caption>
        <thead>
          <tr>
            <th scope="col">Setting</th>
            {TIER_ORDER.map((t) => (
              <th key={t} scope="col">
                {TIER_NAME[t]}
              </th>
            ))}
            <th scope="col">
              HyperCore <Pill tone="warn">Coming</Pill>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {TIER_ORDER.map((t) => (
                <td key={t} className="num">
                  {value(t)}
                </td>
              ))}
              <td className={ui.muted}>Not yet</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
