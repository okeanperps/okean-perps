"use client";

import type { Address } from "viem";
import { useAccountHistory } from "@/hooks/useAccount";
import { formatUtc, shortAddress } from "@/lib/format";
import { describeEvent, EVENT_LABEL } from "@/lib/history";
import styles from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

/** Account history from the indexer; positions and exits never depend on it. */
export function HistoryList({
  account,
  symbols,
}: {
  account: Address;
  /** Market address (lowercase) to its token symbol, for labelling rows. */
  symbols: ReadonlyMap<string, string>;
}) {
  const m = useMarginSymbol();
  const history = useAccountHistory(account);

  if (history.unavailable) {
    return (
      <p className={styles.empty}>
        {history.configured
          ? "History is unavailable right now."
          : "History is not on the site yet."}{" "}
        Your positions and exits above are read from the chain and work as normal.
      </p>
    );
  }
  if (history.isPending) {
    return (
      <p className={styles.empty} role="status">
        Loading history&hellip;
      </p>
    );
  }
  const events = history.data?.pages.flatMap((page) => page.events) ?? [];
  if (events.length === 0) {
    return <p className={styles.empty}>No history for this account yet.</p>;
  }

  return (
    <div className={styles.historyWrap}>
      <table className={styles.history}>
        <caption className={styles.visuallyHidden}>Account history, newest first, in UTC</caption>
        <thead>
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">Market</th>
            <th scope="col">Event</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={`${event.tx}:${event.logIndex}`}>
              <td className="num">{formatUtc(event.time).replace(" UTC", "")}</td>
              <td>{symbols.get(event.market.toLowerCase()) ?? shortAddress(event.market)}</td>
              <td>{EVENT_LABEL[event.type] ?? event.type}</td>
              <td className="num">{describeEvent(event, m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {history.hasNextPage && (
        <button
          type="button"
          className={styles.buttonQuiet}
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {history.isFetchingNextPage ? "Loading…" : "Show older"}
        </button>
      )}
    </div>
  );
}
