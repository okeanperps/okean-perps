"use client";

import type { ActivitySources } from "@/hooks/activitySources";
import { useActivity, useItemNames, type NetworkActivity } from "@/hooks/useActivity";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import { formatAgo, formatSize, formatUsdc, shortAddress } from "@/lib/format";
import { explorerTxUrl, NETWORKS } from "@/lib/network";
import { FiguresPill } from "./FiguresPill";
import { Pill } from "./Pill";
import styles from "./ActivityFeed.module.css";
import ui from "./ui.module.css";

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
  /** The market's name, or null while its token's symbol is being read. */
  name: string | null;
  now: bigint;
  showChain: boolean;
}) {
  const network = NETWORKS[item.network];
  const margin = useMarginSymbol(item.network);
  let kind: string;
  let detail: string;
  if (item.kind === "etch") {
    kind = "Etched";
    detail = `New rune · ${item.symbol}`;
  } else if (item.kind === "mintOut") {
    kind = "Minted out";
    detail = `${BigInt(item.mints).toLocaleString("en-US")} mints`;
  } else if (item.kind === "perpOpen") {
    kind = "Perp live";
    detail = `Rune market · ${item.symbol}`;
  } else if (item.kind === "launch") {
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
        {name ?? (
          <span className={styles.placeholder}>
            <span className={ui.visuallyHidden}>Reading the name</span>
          </span>
        )}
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
          aria-label={`${kind}${name ? ` ${name}` : ""}: transaction on the ${network.EXPLORER_NAME}`}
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
  const names = useItemNames(sources.networks, activity.items);
  const now = useNow(5_000);

  if (activity.unavailable && place === "home") return null;

  // The token's symbol; a placeholder while it is read, and the short address only when it
  // cannot be read.
  const nameOf = (item: NetworkActivity): string | null => {
    const { token, symbol, pending } = names(item);
    if (symbol !== null) return symbol;
    return pending ? null : shortAddress(token ?? item.market ?? item.txHash);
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
        <p className={styles.note}>No launches, trades, liquidations or runes yet.</p>
      ) : (
        <ul className={styles.list} aria-label="Latest launches, trades, liquidations and runes">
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
