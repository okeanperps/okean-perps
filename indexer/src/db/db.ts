import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { BLOCK_TABLES, SCHEMA, SCHEMA_VERSION } from "./schema.js";

export type Db = Database.Database;

export interface Identity {
  chainId: number;
  deployBlock: bigint;
  factory: string;
}

export class DatabaseMismatchError extends Error {}

/** Opens the database, creates the schema, and checks it belongs to this deployment. */
export function openDatabase(path: string, identity: Identity): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(SCHEMA);

  const expected: Record<string, string> = {
    schema_version: String(SCHEMA_VERSION),
    chain_id: String(identity.chainId),
    deploy_block: identity.deployBlock.toString(),
    factory: identity.factory.toLowerCase(),
  };
  const read = db.prepare<[string], { value: string }>("SELECT value FROM meta WHERE key = ?");
  const write = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
  db.transaction(() => {
    for (const [key, value] of Object.entries(expected)) {
      const row = read.get(key);
      if (row === undefined) write.run(key, value);
      else if (row.value !== value) {
        db.close();
        throw new DatabaseMismatchError(
          `database ${key} is ${row.value}, expected ${value}: delete the database file to rebuild it`,
        );
      }
    }
  })();
  return db;
}

export function getMeta(db: Db, key: string): string | undefined {
  return db.prepare<[string], { value: string }>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** Last block fully written, or undefined before the first one. */
export function getCursor(db: Db): bigint | undefined {
  const value = getMeta(db, "cursor");
  return value === undefined ? undefined : BigInt(value);
}

export function setCursor(db: Db, block: bigint): void {
  setMeta(db, "cursor", block.toString());
}

export interface StoredBlock {
  number: number;
  hash: string;
  parent_hash: string;
  time: number;
}

export function getBlock(db: Db, number: bigint): StoredBlock | undefined {
  return db
    .prepare<[number], StoredBlock>("SELECT number, hash, parent_hash, time FROM blocks WHERE number = ?")
    .get(Number(number));
}

/** Stored blocks at or below `number`, newest first, at most `limit`. */
export function blocksDownFrom(db: Db, number: bigint, limit: number): StoredBlock[] {
  return db
    .prepare<[number, number], StoredBlock>(
      "SELECT number, hash, parent_hash, time FROM blocks WHERE number <= ? ORDER BY number DESC LIMIT ?",
    )
    .all(Number(number), limit);
}

export function putBlock(db: Db, block: StoredBlock): void {
  db.prepare(
    "INSERT INTO blocks (number, hash, parent_hash, time) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT (number) DO UPDATE SET hash = excluded.hash, parent_hash = excluded.parent_hash, time = excluded.time",
  ).run(block.number, block.hash, block.parent_hash, block.time);
}

/** Removes everything above `ancestor` and moves the cursor back to it, in one transaction. */
export function rollbackTo(db: Db, ancestor: bigint): void {
  const n = Number(ancestor);
  db.transaction(() => {
    for (const table of BLOCK_TABLES) {
      const column = table === "blocks" ? "number" : "block";
      db.prepare(`DELETE FROM ${table} WHERE ${column} > ?`).run(n);
    }
    db.prepare("UPDATE markets SET replaced_by = NULL, replaced_block = NULL WHERE replaced_block > ?").run(n);
    db.prepare(
      "UPDATE markets SET wind_down_started_at = NULL, close_expired_opens_at = NULL, wind_down_block = NULL " +
        "WHERE wind_down_block > ?",
    ).run(n);
    setCursor(db, ancestor);
  })();
}
