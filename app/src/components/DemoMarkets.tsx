"use client";

import { AppLink as Link } from "@/components/AppLink";
import type { ReactNode } from "react";
import { useDemoMarkets, type DemoNetworkState } from "@/hooks/useDemoMarkets";
import { useMarginSymbolOrNull } from "@/hooks/useMarginToken";
import { formatPrice, shortAddress } from "@/lib/format";
import { demoLink, NETWORKS, type NetworkKey } from "@/lib/network";
import { PriceStatusPill, TierPill } from "./MarketPills";
import { Pill } from "./Pill";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";
import { WindDownPill } from "./WindDown";

/** The chain and margin token of a demo market, as its card names them. */
function Where({ network }: { network: NetworkKey }) {
  const margin = useMarginSymbolOrNull(network);
  return (
    <span className={styles.pickMeta}>
      {NETWORKS[network].FAMILY}
      {margin && <> &middot; {margin}</>}
    </span>
  );
}

function NetworkCards({ state }: { state: DemoNetworkState }) {
  const { network } = state;
  const markets = (state.markets ?? []).filter((m) => m.ok && m.active);
  return (
    <>
      {markets.map(
        (m) =>
          m.ok && (
            <li key={m.address}>
              <Link
                href={demoLink(`/markets/?market=${m.address}`, network)}
                className={styles.pick}
              >
                <span className={styles.pickName}>{m.symbol ?? shortAddress(m.token)}</span>
                <Where network={network} />
                <span className="num">{formatPrice(m.price)}</span>
                <TierPill tier={m.tier} />
                {m.priceStatus !== "live" && <PriceStatusPill status={m.priceStatus} />}
                {m.windDownOpensAt !== null && <WindDownPill />}
              </Link>
            </li>
          ),
      )}
      {(state.pools ?? []).map((p) => (
        <li key={p.pool}>
          <div className={`${styles.pick} ${styles.pickSoon}`}>
            <span className={styles.pickName}>{p.symbol ?? shortAddress(p.token)}</span>
            <Where network={network} />
            <Pill tone="accent">Opens soon</Pill>
          </div>
        </li>
      ))}
    </>
  );
}

/**
 * The demo markets on the Markets page: every market on the demo networks' factories, read from
 * the chain like any other, and the seeded pools whose markets have not opened yet. Test tokens
 * only, so the section says so first. `activity`, the demo networks' live activity when the page
 * shows it, goes under the heading, above the markets.
 */
export function DemoMarkets({ activity = null }: { activity?: ReactNode }) {
  const states = useDemoMarkets();
  if (states.length === 0) return <>{activity}</>;
  const pending = states.every((s) => s.isPending);
  const shown = states.some(
    (s) => (s.markets ?? []).some((m) => m.ok && m.active) || (s.pools ?? []).length > 0,
  );
  // A chain with nothing to show yet: either read of it failed, or one is still on its way.
  const empty = (s: DemoNetworkState) =>
    !(s.markets ?? []).some((m) => m.ok && m.active) && (s.pools ?? []).length === 0;
  const silent = states.filter((s) => s.isError && empty(s));
  const waiting = pending ? [] : states.filter((s) => s.isPending && !s.isError && empty(s));
  return (
    <section aria-labelledby="demo-markets-title" className={ui.section}>
      <div className={styles.head}>
        <h2 id="demo-markets-title">Demo markets</h2>
        <p className={ui.hint}>
          Trade with free test tokens. No real funds.{" "}
          <Link href="/docs/#demo-markets">How demo markets work</Link>.{" "}
          <Link href="/quantum/">Trade them from a quantum account</Link>
        </p>
      </div>
      {activity}
      {pending ? (
        <p className={ui.empty} role="status">
          Reading the demo markets&hellip;
        </p>
      ) : shown ? (
        <ul className={styles.picker}>
          {states.map((state) => (
            <NetworkCards key={state.network} state={state} />
          ))}
        </ul>
      ) : silent.length === 0 && waiting.length === 0 ? (
        <p className={ui.empty}>No markets yet. Demo markets show here as soon as they open.</p>
      ) : null}
      {waiting.map((s) => (
        <p key={s.network} className={ui.hint} role="status">
          Reading the {NETWORKS[s.network].FAMILY} demo markets&hellip;
        </p>
      ))}
      {silent.map((s) => (
        <p key={s.network} className={ui.hint} role="status">
          {NETWORKS[s.network].FAMILY} did not answer. Its demo markets show as soon as it does.
        </p>
      ))}
    </section>
  );
}
