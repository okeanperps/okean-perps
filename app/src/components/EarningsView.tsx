"use client";

import { useEarnings, useTokenSymbols, type NetworkEarnings } from "@/hooks/useEarnings";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { formatUsdc } from "@/lib/format";
import { NETWORKS, type NetworkKey } from "@/lib/network";
import { EarningsStats, totalFees } from "./EarningsCard";
import { EarningsTable } from "./EarningsTable";
import { FiguresPill } from "./FiguresPill";
import { Pill } from "./Pill";
import styles from "./EarningsView.module.css";
import ui from "./ui.module.css";

/** How a demo network's figures are labelled: demo, in its test token. */
export function demoFiguresLabel(margin: string) {
  return `Demo figures · ${margin}`;
}

/** One network's earnings: its totals, then each of its markets. Never summed with another's. */
function NetworkBlock({ state, demo }: { state: NetworkEarnings; demo: boolean }) {
  const { network, data } = state;
  const names = useTokenSymbols(network, data?.markets.map((m) => m.token) ?? []);
  const settings = NETWORKS[network];
  const margin = useMarginSymbol(network);
  const label = demo ? <Pill tone="accent">{demoFiguresLabel(margin)}</Pill> : <FiguresPill />;
  const title = `${demo ? "" : "All markets on "}${settings.CHAIN_LABEL}`;
  const id = `earnings-${network}`;

  if (state.isError) {
    return (
      <p className={ui.hint} role="status">
        Earnings on {settings.CHAIN_LABEL} are unavailable right now; they show as soon as its
        indexer answers.
      </p>
    );
  }
  if (!data) {
    return (
      <p className={ui.hint} role="status">
        Reading earnings on {settings.CHAIN_LABEL}&hellip;
      </p>
    );
  }
  return (
    <section aria-labelledby={id} className={ui.card}>
      <div className={styles.sectionHead}>
        <h3 id={id}>{title}</h3>
        {label}
      </div>
      <EarningsStats figures={data.totals} margin={margin} />
      <p className={ui.hint}>
        All trading fees: {formatUsdc(totalFees(data.totals))} {margin}.
      </p>
      {data.markets.length === 0 ? (
        <p className={ui.empty}>No market has taken a trading fee yet.</p>
      ) : (
        <EarningsTable rows={data.markets} names={names} margin={margin} network={network} />
      )}
    </section>
  );
}

/**
 * Fee earnings from each network's own indexer: `main`, the selected network, when it has one;
 * then the demo networks, under their own heading. Each network's totals stay its own.
 */
export function EarningsLive({
  main,
  demos,
}: {
  main: NetworkKey | null;
  demos: readonly NetworkKey[];
}) {
  const networks = main ? [main, ...demos] : [...demos];
  const states = useEarnings(networks);

  if (states.every((s) => s.isError)) {
    return <p className={ui.empty}>Earnings are not available yet.</p>;
  }
  const mainState = main ? states[0] : undefined;
  const demoStates = main ? states.slice(1) : states;
  return (
    <>
      {mainState && <NetworkBlock state={mainState} demo={false} />}
      {demoStates.length > 0 && (
        <section aria-labelledby="demo-earnings-title" className={ui.section}>
          <div className={styles.sectionHead}>
            <h2 id="demo-earnings-title">Demo markets</h2>
          </div>
          <p className={ui.hint}>
            Earned in free test tokens on the demo networks: no real funds. Each network&rsquo;s
            figures are its own and are not added to any other&rsquo;s.
          </p>
          {demoStates.map((state) => (
            <NetworkBlock key={state.network} state={state} demo />
          ))}
        </section>
      )}
    </>
  );
}
