"use client";

import type { ActivitySources } from "@/hooks/activitySources";
import { useActivity, useMarketSymbols, type NetworkActivity } from "@/hooks/useActivity";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import { formatAgo, formatSize, formatUsdc, shortAddress } from "@/lib/format";
import { explorerTxUrl, NETWORKS } from "@/lib/network";
import { FiguresPill } from "./FiguresPill";
import { Pill } from "./Pill";
import styles from "./ActivityFeed.module.css";

export type ActivityPlace = "home" | "markets";

/** How the feed labels figures from the demo networks, after the Demo markets section's wording. */
export const DEMO_ACTIVITY_LABEL = "Demo markets · test tokens";

const TIER_LABEL = { guarded: "Guarded", standard: "Standard" } as const;

function abs(value: bigint) {
  return value < 0n ? -value : value;
}

function Item({
  item,
  name,
  now,
  showChain,
}: {
  item: NetworkActivity;
  name: string;
  now: bigint;
  showChain: boolean;
}) {
  const network = NETWORKS[item.network];
  const margin = useMarginSymbol(item.network);
  let kind: string;
  let detail: string;
  if (item.kind === "launch") {
    kind = "New market";
    detail = `${TIER_LABEL[item.tier] ?? item.tier} tier`;
  } else if (item.kind === "trade") {
    const delta = BigInt(item.sizeDelta);
    kind = delta < 0n ? "Sell" : "Buy";
    detail = `${formatSize(abs(delta))} · ${formatUsdc(BigInt(item.notional))} ${margin}`;
  } else {
    kind = "Liquidation";
    detail = formatSize(abs(BigInt(item.sizeClosed)));
    if (item.fee != null) detail += ` · fee ${formatUsdc(BigInt(item.fee))} ${margin}`;
  }
  return (
    <li className={styles.item}>
      <span className={styles.what}>
        <span className={styles.kind} data-kind={item.kind}>
          {kind}
        </span>
        {name}
      </span>
      <span className={styles.amount}>{detail}</span>
      <span className={styles.meta}>
        <time dateTime={new Date(item.time * 1000).toISOString()}>
          {formatAgo(item.time, now)}
          {showChain && <> &middot; {network.FAMILY}</>}
        </time>
        <a
          href={explorerTxUrl(network, item.txHash)}
          target="_blank"
          rel="noreferrer"
          aria-label={`${kind} ${name}: transaction on the ${network.EXPLORER_NAME}`}
        >
          Transaction
        </a>
      </span>
    </li>
  );
}

/**
 * "Happening now": the latest launches, trades and liquidations from `sources`, each from its own
 * indexer. With no indexer answering, the home page shows nothing and the markets page a line.
 */
export function ActivityFeed({
  sources,
  place,
}: {
  sources: ActivitySources;
  place: ActivityPlace;
}) {
  const activity = useActivity(sources);
  const symbols = useMarketSymbols(sources.networks);
  const now = useNow(5_000);

  if (activity.unavailable && place === "home") return null;

  const nameOf = (item: NetworkActivity) => {
    const known = symbols(item.network);
    return (
      known.get(item.market.toLowerCase()) ??
      (item.kind === "launch" ? known.get(item.token.toLowerCase()) : undefined) ??
      shortAddress(item.kind === "launch" ? item.token : item.market)
    );
  };

  return (
    <section aria-labelledby="activity-title" className={styles.feed}>
      <div className={styles.head}>
        <span className={styles.live} aria-hidden="true" />
        <h2 id="activity-title">Happening now</h2>
        {sources.demo ? <Pill tone="accent">{DEMO_ACTIVITY_LABEL}</Pill> : <FiguresPill />}
      </div>
      {activity.unavailable ? (
        <p className={styles.note}>Live activity is not available yet.</p>
      ) : activity.isPending ? (
        <p className={styles.note} role="status">
          Reading the latest activity&hellip;
        </p>
      ) : activity.items.length === 0 ? (
        <p className={styles.note}>No launches, trades or liquidations yet.</p>
      ) : (
        <ul className={styles.list} aria-label="Latest launches, trades and liquidations">
          {activity.items.map((item) => (
            <Item
              key={`${item.network}-${item.txHash}-${item.logIndex}`}
              item={item}
              name={nameOf(item)}
              now={now}
              showChain={sources.networks.length > 1}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
