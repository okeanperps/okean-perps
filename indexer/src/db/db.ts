import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { BLOCK_TABLES, SCHEMA, SCHEMA_VERSION } from "./schema.js";

/** A prepared statement, typed by its parameters and the rows it returns. */
export interface Statement<P extends unknown[], R> {
  run(...params: P): void;
  get(...params: P): R | undefined;
  all(...params: P): R[];
}

/**
 * The database: Node's built-in SQLite, so nothing native is compiled on install. Statements are
 * cached by their SQL, and transaction() nests through savepoints.
 */
export class Db {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private depth = 0;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare<P extends unknown[] = unknown[], R = Record<string, unknown>>(sql: string): Statement<P, R> {
    let statement = this.statements.get(sql);
    if (statement === undefined) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    const s = statement;
    const args = (params: P) => params as unknown as SQLInputValue[];
    return {
      run: (...params) => void s.run(...args(params)),
      get: (...params) => s.get(...args(params)) as R | undefined,
      all: (...params) => s.all(...args(params)) as R[],
    };
  }

  /** Wraps `fn` so that it runs in one transaction: all of it is written, or none of it. */
  transaction<A extends unknown[], T>(fn: (...args: A) => T): (...args: A) => T {
    return (...args) => {
      const name = `s${this.depth}`;
      this.db.exec(this.depth === 0 ? "BEGIN" : `SAVEPOINT ${name}`);
      this.depth++;
      try {
        const result = fn(...args);
        this.depth--;
        this.db.exec(this.depth === 0 ? "COMMIT" : `RELEASE ${name}`);
        return result;
      } catch (error) {
        this.depth--;
        if (this.db.isOpen) {
          this.db.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
        }
        throw error;
      }
    };
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}

export interface Identity {
  chainId: number;
  deployBlock: bigint;
  factory: string;
}

export class DatabaseMismatchError extends Error {}

/** Opens the database, creates the schema, and checks it belongs to this deployment. */
export function openDatabase(path: string, identity: Identity): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Db(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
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
    const runeCursor = getMeta(db, "rune_cursor");
    if (runeCursor !== undefined && BigInt(runeCursor) > ancestor) setMeta(db, "rune_cursor", ancestor.toString());
  })();
}
