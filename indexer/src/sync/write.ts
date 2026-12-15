import { putBlock, setCursor, type Db } from "../db/db.js";
import type { BlockBatch } from "./decode.js";
import type { AccountSnapshotRow, MarketSnapshotRow } from "./snapshots.js";

function insert(db: Db, table: string, row: object, conflict: "IGNORE" | "REPLACE" = "IGNORE"): void {
  const keys = Object.keys(row);
  const sql = `INSERT OR ${conflict} INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((k) => `@${k}`).join(", ")})`;
  db.prepare(sql).run(row);
}

export function writeSnapshots(db: Db, markets: MarketSnapshotRow[], accounts: AccountSnapshotRow[]): void {
  for (const row of markets) insert(db, "market_snapshots", row, "REPLACE");
  for (const row of accounts) insert(db, "account_snapshots", row, "REPLACE");
}

/** The block's rune rows; a replayed block inserts nothing twice. */
export function writeRuneRows(db: Db, batch: Pick<BlockBatch, "runes" | "runeEvents">): void {
  for (const row of batch.runes) insert(db, "runes", row);
  for (const row of batch.runeEvents) insert(db, "rune_events", row);
}

/**
 * Writes one block: its header, every row decoded from it, the state read at it, and the
 * cursor, all in one transaction. A crash leaves the whole block or none of it; a replayed
 * block inserts nothing twice, since every row is keyed by (block, log index).
 */
export function writeBlock(
  db: Db,
  batch: BlockBatch,
  markets: MarketSnapshotRow[],
  accounts: AccountSnapshotRow[],
): void {
  db.transaction(() => {
    putBlock(db, { number: Number(batch.number), hash: batch.hash, parent_hash: batch.parentHash, time: batch.time });
    for (const row of batch.pools) insert(db, "pools", row);
    for (const row of batch.markets) insert(db, "markets", row);
    for (const r of batch.replacements) {
      db.prepare("UPDATE markets SET replaced_by = ?, replaced_block = ? WHERE address = ?").run(
        r.newMarket,
        Number(batch.number),
        r.oldMarket,
      );
    }
    for (const w of batch.windDowns) {
      db.prepare(
        "UPDATE markets SET wind_down_started_at = ?, close_expired_opens_at = ?, wind_down_block = ? WHERE address = ?",
      ).run(w.startedAt, w.closeExpiredOpensAt, Number(batch.number), w.market);
    }
    for (const row of batch.events) insert(db, "events", row);
    for (const row of batch.trades) insert(db, "trades", row);
    for (const row of batch.prices) insert(db, "price_updates", row);
    writeRuneRows(db, batch);
    writeSnapshots(db, markets, accounts);
    setCursor(db, batch.number);
  })();
}
