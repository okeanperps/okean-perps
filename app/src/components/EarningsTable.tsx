"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useState } from "react";
import { formatUsdc, shortAddress } from "@/lib/format";
import type { MarketEarnings } from "@/lib/indexer";
import { demoLink, type NetworkKey } from "@/lib/network";
import styles from "./EarningsView.module.css";
import ui from "./ui.module.css";

export type EarningsColumn =
  "toCreator" | "creatorClaimed" | "creatorUnclaimed" | "toVault" | "last24h";

const COLUMNS: ReadonlyArray<{ key: EarningsColumn; label: string }> = [
  { key: "toCreator", label: "Creator earned" },
  { key: "creatorClaimed", label: "Claimed" },
  { key: "creatorUnclaimed", label: "Unclaimed" },
  { key: "toVault", label: "Vault earned" },
  { key: "last24h", label: "Creator, last 24 h" },
];

function value(row: MarketEarnings, key: EarningsColumn): bigint {
  return BigInt(key === "last24h" ? row.last24h.toCreator : row[key]);
}

/** Rows ordered by `key`, largest first or last; ties keep the indexer's order. */
export function sortEarnings(
  rows: readonly MarketEarnings[],
  key: EarningsColumn,
  descending: boolean,
): MarketEarnings[] {
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const x = value(a.row, key);
      const y = value(b.row, key);
      if (x === y) return a.i - b.i;
      return (x < y ? -1 : 1) * (descending ? -1 : 1);
    })
    .map(({ row }) => row);
}

/** Each market's fee earnings, sortable by any amount column. */
export function EarningsTable({
  rows,
  names,
  margin,
  network,
}: {
  rows: readonly MarketEarnings[];
  names: Map<string, string>;
  margin: string;
  network: NetworkKey;
}) {
  const [sort, setSort] = useState<{ key: EarningsColumn; descending: boolean }>({
    key: "toCreator",
    descending: true,
  });
  const sorted = sortEarnings(rows, sort.key, sort.descending);
  const pick = (key: EarningsColumn) =>
    setSort((s) => ({ key, descending: s.key === key ? !s.descending : true }));

  return (
    <div className={ui.historyWrap}>
      <table className={ui.history}>
        <caption className={ui.visuallyHidden}>
          Fee earnings per market, amounts in {margin}. Column buttons sort the table.
        </caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            {COLUMNS.map((c) => {
              const active = sort.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  <button type="button" className={styles.sort} onClick={() => pick(c.key)}>
                    {c.label}
                    <span className={styles.arrow} aria-hidden="true">
                      {active ? (sort.descending ? "▼" : "▲") : ""}
                    </span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const name =
              names.get(row.market.toLowerCase()) ??
              names.get(row.token.toLowerCase()) ??
              shortAddress(row.token);
            return (
              <tr key={row.market}>
                <th scope="row">
                  <Link href={demoLink(`/markets/?market=${row.market}`, network)}>{name}</Link>
                </th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className="num">
                    {formatUsdc(value(row, c.key))}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
