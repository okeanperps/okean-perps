"use client";

import type { Address } from "viem";
import { useActivity, useMarketSymbols } from "@/hooks/useActivity";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import { useNow } from "@/hooks/useNow";
import { formatAgo, formatSize, formatUsdc, shortAddress } from "@/lib/format";
import type { ActivityItem } from "@/lib/indexer";
import { explorerTxUrl } from "@/lib/network";
import { FiguresPill } from "./FiguresPill";
import styles from "./ActivityFeed.module.css";

export type ActivityPlace = "home" | "markets";

const TIER_LABEL = { guarded: "Guarded", standard: "Standard" } as const;

function abs(value: bigint) {
  return value < 0n ? -value : value;
}

function Item({
  item,
  name,
  margin,
  now,
}: {
  item: ActivityItem;
  name: string;
  margin: string;
  now: bigint;
}) {
  const network = useNetwork();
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
        <time dateTime={new Date(item.time * 1000).toISOString()}>{formatAgo(item.time, now)}</time>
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
 * "Happening now": the latest launches, trades and liquidations on the selected network, from its
 * own indexer. On the home page it shows nothing when there is no indexer to read; on the markets
 * page it says so in a line.
 */
export function ActivityFeed({ factory, place }: { factory: Address; place: ActivityPlace }) {
  const activity = useActivity();
  const symbols = useMarketSymbols(factory);
  const margin = useMarginSymbol();
  const now = useNow(5_000);

  if (activity.unavailable && place === "home") return null;

  const nameOf = (item: ActivityItem) =>
    symbols.get(item.market.toLowerCase()) ??
    (item.kind === "launch" ? symbols.get(item.token.toLowerCase()) : undefined) ??
    shortAddress(item.kind === "launch" ? item.token : item.market);

  return (
    <section aria-labelledby="activity-title" className={styles.feed}>
      <div className={styles.head}>
        <span className={styles.live} aria-hidden="true" />
        <h2 id="activity-title">Happening now</h2>
        <FiguresPill />
      </div>
      {activity.unavailable ? (
        <p className={styles.note}>
          {activity.configured
            ? "Live activity comes from the indexer, which is unavailable right now."
            : "Live activity is not available yet."}
        </p>
      ) : activity.isPending || !activity.data ? (
        <p className={styles.note} role="status">
          Reading the latest activity&hellip;
        </p>
      ) : activity.data.activity.length === 0 ? (
        <p className={styles.note}>No launches, trades or liquidations yet.</p>
      ) : (
        <ul className={styles.list} aria-label="Latest launches, trades and liquidations">
          {activity.data.activity.map((item) => (
            <Item
              key={`${item.txHash}-${item.logIndex}`}
              item={item}
              name={nameOf(item)}
              margin={margin}
              now={now}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
