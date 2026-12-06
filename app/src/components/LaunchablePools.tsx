"use client";

import { useDeferredValue, useState } from "react";
import type { Address } from "viem";
import { AppLink as Link } from "@/components/AppLink";
import { ChainLabel } from "@/components/NetworkName";
import { useLaunchablePools } from "@/hooks/useLaunchablePools";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import { useNow } from "@/hooks/useNow";
import { useTransaction } from "@/hooks/useTransaction";
import { useConnection } from "@/hooks/useWallet";
import {
  formatCountdown,
  formatDuration,
  formatPrice,
  formatUsdc,
  shortAddress,
} from "@/lib/format";
import { formatFee } from "@/lib/launch";
import type { LaunchablePool, PricePoint } from "@/lib/launchablePools";
import { explorerAddressUrl } from "@/lib/network";
import { registerPool } from "@/lib/tx";
import { Pill } from "./Pill";
import { TxStatus } from "./TxStatus";
import styles from "./LaunchablePools.module.css";
import ui from "./ui.module.css";

/** Pools shown before "Show all". */
const FIRST_SHOWN = 6;

/**
 * Pools that can become markets: the selected network's stablecoin pools on the DEX factory the
 * market factory accepts, deep enough for the Guarded tier, deepest first. They are pools, not
 * markets; each shows the step the factory's rules put it at. Renders nothing when the build found
 * no pools to check.
 */
export function LaunchablePools({ factory }: { factory: Address }) {
  const stable = useMarginSymbol();
  const network = useNetwork();
  const found = useLaunchablePools(factory);
  const [showAll, setShowAll] = useState(false);
  // The rows render as a deferred update, which React can split up: the list arrives after the
  // page is interactive, and drawing it all in one go would hold up input.
  const data = useDeferredValue(found.data);
  if (found.listed === 0) return null;

  const guarded = found.guarded;
  const pools = data?.pools ?? [];
  const checking = found.isPending || (found.data !== undefined && data === undefined);
  const shown = showAll ? pools : pools.slice(0, FIRST_SHOWN);

  return (
    <section aria-labelledby="launchable-title" className={styles.section}>
      <div className={styles.head}>
        <h2 id="launchable-title">Pools that can become markets</h2>
        <Pill>Not markets</Pill>
      </div>
      {/* Short blocks of text only: this section paints after the page's first view, so no
          single block in it should outgrow what the page painted first. */}
      <p className={ui.hint}>
        Nothing here can be traded yet: {stable} pools deep enough for a Guarded market.
      </p>
      <details className={styles.how}>
        <summary>How a pool becomes a market</summary>
        <ul>
          <li>
            Each is a Uniswap v3 pool pairing a token with {stable} on {network.DEX_LABEL}.
          </li>
          {guarded && (
            <li>
              Anyone can register one. Its {formatDuration(guarded.minPoolAge)} watch period starts
              at registration; after it, a Guarded market can launch with a stake of at least{" "}
              {formatUsdc(guarded.minCreatorStake)} {stable}.
            </li>
          )}
          <li>
            Depth is what it costs to move the pool&rsquo;s price 2%. Until the watch period ends it
            is worked out here as the market factory does; after, the factory gives it.
          </li>
          <li>
            The factory also counts the pool&rsquo;s depth over the watch period, so the figure at
            launch can be lower.
          </li>
        </ul>
      </details>

      {found.tiersError || found.isError ? (
        <div className={ui.empty} role="alert">
          <p>
            <ChainLabel /> did not answer. The pools load as soon as it does.
          </p>
          <button type="button" className={ui.buttonQuiet} onClick={() => void found.refetch()}>
            Try again
          </button>
        </div>
      ) : checking || !guarded ? (
        <p className={ui.empty} role="status">
          Checking {found.listed} {stable} pools on <ChainLabel />
          &hellip;
        </p>
      ) : pools.length === 0 ? (
        <p className={ui.empty}>
          None of the {found.listed} {stable} pools is deep enough for a Guarded market yet: moving
          its price 2% must cost at least {formatUsdc(guarded.minMoveCost)} {stable}.
        </p>
      ) : (
        <>
          <ul className={ui.list} aria-label="Pools, deepest first">
            {shown.map((pool) => (
              <PoolRow key={pool.pool} factory={factory} pool={pool} stable={stable} />
            ))}
          </ul>
          {pools.length > FIRST_SHOWN && (
            <button
              type="button"
              className={ui.buttonQuiet}
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show fewer pools" : `Show all ${pools.length} pools`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function PoolRow({
  factory,
  pool,
  stable,
}: {
  factory: Address;
  pool: LaunchablePool;
  stable: string;
}) {
  const network = useNetwork();
  const name = pool.symbol ?? shortAddress(pool.token);
  return (
    <li className={ui.card}>
      <div className={ui.cardHead}>
        <h3>{name}</h3>
        {pool.name && pool.name !== pool.symbol && (
          <span className={styles.name} title={pool.name}>
            {pool.name}
          </span>
        )}
        <span className={`num ${ui.muted}`}>{formatFee(pool.fee)} pool</span>
        <a
          className={`num ${ui.muted}`}
          href={explorerAddressUrl(network, pool.pool)}
          target="_blank"
          rel="noreferrer"
        >
          {shortAddress(pool.pool)}
          <span className={ui.visuallyHidden}> on {network.EXPLORER_NAME}</span>
        </a>
      </div>
      <div className={styles.body}>
        <dl className={ui.stats}>
          <div>
            <dt>30-minute average price</dt>
            <dd>
              {formatPrice(pool.twapPrice)} {stable}
            </dd>
          </div>
          <div>
            <dt>Cost to move the price 2%</dt>
            <dd>
              {formatUsdc(pool.moveCost)} {stable}
            </dd>
          </div>
          <div>
            <dt>Guarded open-interest cap</dt>
            <dd>
              {formatUsdc(pool.guardedCap)} {stable}
            </dd>
          </div>
        </dl>
        <Sparkline points={pool.history} stable={stable} />
      </div>
      <p className={ui.hint}>
        {pool.depthSource === "factory"
          ? "From the market factory's own check."
          : pool.stage.kind === "unregistered"
            ? "Over the last 30 minutes; the figure at launch can be lower."
            : "Over the last 30 minutes and since registration."}
      </p>
      <Step factory={factory} pool={pool} />
    </li>
  );
}

/** The step the factory's rules put the pool at: register, wait, or launch. */
function Step({ factory, pool }: { factory: Address; pool: LaunchablePool }) {
  const now = useNow(1_000);
  const { stage } = pool;
  if (stage.kind === "unregistered") return <Register factory={factory} pool={pool} />;
  if (stage.kind === "watching" && now < stage.readyAt) {
    return (
      <p className={styles.step}>
        <Pill tone="warn">Being watched</Pill>{" "}
        <span>
          Guarded launch opens in{" "}
          <span className={ui.countdown}>{formatCountdown(stage.readyAt - now)}</span>
        </span>
      </p>
    );
  }
  return (
    <p className={styles.step}>
      <Pill tone="accent">Watch period passed</Pill>{" "}
      <Link href={`/launch/?pool=${pool.pool}`} className={ui.button}>
        Launch this market
      </Link>
    </p>
  );
}

function Register({ factory, pool }: { factory: Address; pool: LaunchablePool }) {
  const tx = useTransaction();
  const connection = useConnection();
  const connected = connection.status === "connected";
  return (
    <div className={styles.register}>
      <p className={styles.step}>
        <button
          type="button"
          className={ui.button}
          disabled={tx.busy || !connected}
          // The pool already answers for 30 minutes, so it is asked to keep no more readings.
          onClick={() =>
            void tx.run([
              { label: "Register pool", send: () => registerPool(factory, pool.pool, 0) },
            ])
          }
        >
          Register this pool
        </button>
      </p>
      <p className={ui.hint}>
        {connected ? "" : "Connect a wallet to register. "}
        <Link href={`/launch/?token=${pool.token}`}>Register from the launch page</Link> to choose
        how many price readings the pool keeps.
      </p>
      <TxStatus
        state={tx.state}
        steps={1}
        doneText="Pool registered. Its watch period has started."
      />
    </div>
  );
}

const WIDTH = 160;
const HEIGHT = 44;

/** A small line of the pool's time-averaged price, with its range in words. */
function Sparkline({ points, stable }: { points: readonly PricePoint[]; stable: string }) {
  if (points.length < 2) return null;
  const first = points[0]!;
  const last = points.at(-1)!;
  const ys = points.map((p) => Number(p.price));
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo || 1;
  const x = (i: number) => 2 + (i / (points.length - 1)) * (WIDTH - 4);
  const y = (v: number) => 3 + (1 - (v - lo) / span) * (HEIGHT - 6);
  const d = ys.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  // Each point averages the interval before it, so the chart covers one interval more.
  const covered = ((last.time - first.time) * points.length) / (points.length - 1);
  const period =
    covered >= 7200 ? `${Math.round(covered / 3600)} hours` : `${Math.round(covered / 60)} minutes`;
  const label = `Time-averaged price over the last ${period}: from ${formatPrice(first.price)} to ${formatPrice(last.price)} ${stable}.`;
  return (
    <figure className={styles.spark}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        // In rem, so it scales with the page.
        style={{ width: `${WIDTH / 16}rem`, height: `${HEIGHT / 16}rem` }}
        role="img"
        aria-label={label}
      >
        <path d={d} />
      </svg>
      <figcaption className={ui.hint}>Last {period}</figcaption>
    </figure>
  );
}
