import type { Db } from "../db/db.js";
import type { RuneEventRow, RuneRow } from "../sync/decode.js";
import { ApiError, before, page, type Position } from "./format.js";

/** A rune's stage, worked out as the launcher's status does, at the last indexed block's time. */
export type RuneStatus = "minting" | "mintedOut" | "sealed" | "open" | "failed";

export const RUNES_DEFAULT_LIMIT = 50;
export const RUNES_MAX_LIMIT = 100;
/** Mints shown on a rune's own page, newest first. */
export const RECENT_MINTS = 20;

type Data = Record<string, string | number | boolean>;

function data(row: { data: string }): Data {
  return JSON.parse(row.data) as Data;
}

function ref(row: { block: number; time: number; tx: string; log_index: number }) {
  return { block: row.block, time: row.time, txHash: row.tx, logIndex: row.log_index };
}

/** The rune's latest event called `name`, or undefined. */
function latest(db: Db, runeId: number, name: string): RuneEventRow | undefined {
  return db
    .prepare<[number, string], RuneEventRow>(
      "SELECT * FROM rune_events WHERE rune_id = ? AND name = ? ORDER BY block DESC, log_index DESC LIMIT 1",
    )
    .get(runeId, name);
}

/** What the rune's events say about it: mints, minters, seal, market. */
function progress(db: Db, row: RuneRow, indexedTime: number) {
  const lastMint = latest(db, row.id, "Minted");
  const mints = lastMint === undefined ? "0" : String(data(lastMint).totalMinted);
  const minters =
    db
      .prepare<[number], { n: number }>(
        "SELECT COUNT(DISTINCT account) AS n FROM rune_events WHERE rune_id = ? AND name = 'Minted'",
      )
      .get(row.id)?.n ?? 0;
  const sealed = latest(db, row.id, "Sealed");
  const opened = latest(db, row.id, "MarketOpened");
  let status: RuneStatus;
  if (opened !== undefined) status = "open";
  else if (sealed !== undefined) status = "sealed";
  else if (mints === row.mint_cap) status = "mintedOut";
  else if (BigInt(indexedTime) >= BigInt(row.mint_end)) status = "failed";
  else status = "minting";
  return {
    mints,
    minters,
    status,
    opensAt: sealed === undefined ? null : Number(data(sealed).opensAt),
    market: opened === undefined ? null : String(data(opened).market),
    sealed,
    opened,
  };
}

function runeView(row: RuneRow, p: ReturnType<typeof progress>) {
  return {
    id: row.id,
    name: row.name,
    symbol: row.symbol,
    token: row.token,
    pool: row.pool,
    etcher: row.etcher,
    terms: {
      amountPerMint: row.amount_per_mint,
      mintPrice: row.mint_price,
      mintCap: row.mint_cap,
      mintStart: Number(row.mint_start),
      mintEnd: Number(row.mint_end),
      premineBps: row.premine_bps,
      maxMintsPerWallet: row.max_mints_per_wallet,
    },
    mints: p.mints,
    minters: p.minters,
    status: p.status,
    opensAt: p.opensAt,
    market: p.market,
    etched: ref(row),
  };
}

/** Every rune etched, newest first, a page at a time. */
export function listRunes(db: Db, cursor: Position | undefined, size: number, indexedTime: number) {
  const b = before(cursor);
  const rows = db
    .prepare<unknown[], RuneRow>(`SELECT * FROM runes WHERE 1 = 1${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`)
    .all(...b.params, size + 1);
  const p = page(rows, size);
  return {
    runes: p.items.map((row) => runeView(row, progress(db, row, indexedTime))),
    next: p.nextCursor,
  };
}

/** Rune `id` with its seal, market, creator fees, refunds and latest mints; 404 when unknown. */
export function getRune(db: Db, id: number, indexedTime: number) {
  const row = db.prepare<[number], RuneRow>("SELECT * FROM runes WHERE id = ?").get(id);
  if (row === undefined) throw new ApiError(404, "not_found", "no rune with this id");
  const p = progress(db, row, indexedTime);
  const view = runeView(row, p);
  const events = (name: string) =>
    db
      .prepare<[number, string], RuneEventRow>(
        "SELECT * FROM rune_events WHERE rune_id = ? AND name = ? ORDER BY block DESC, log_index DESC",
      )
      .all(row.id, name);
  const sum = (rows: RuneEventRow[], field: string) =>
    rows.reduce((total, r) => total + BigInt(String(data(r)[field])), 0n).toString();

  const sealed = p.sealed === undefined ? null : data(p.sealed);
  const opened = p.opened === undefined ? null : data(p.opened);
  const refunds = events("Refunded");
  const fees = events("CreatorFeesForwarded");
  const recentMints = db
    .prepare<[number, number], RuneEventRow>(
      "SELECT * FROM rune_events WHERE rune_id = ? AND name = 'Minted' ORDER BY block DESC, log_index DESC LIMIT ?",
    )
    .all(row.id, RECENT_MINTS)
    .map((r) => {
      const d = data(r);
      return {
        ...ref(r),
        minter: String(d.minter),
        count: String(d.count),
        tokens: String(d.tokens),
        paid: String(d.paid),
        totalMinted: String(d.totalMinted),
      };
    });
  return {
    ...view,
    sealedInfo:
      sealed === null || p.sealed === undefined
        ? null
        : {
            ...ref(p.sealed),
            liquidity: String(sealed.liquidity),
            usdcToPool: String(sealed.usdcToPool),
            tokensToPool: String(sealed.tokensToPool),
            stake: String(sealed.stake),
            premine: String(sealed.premine),
            totalSupply: String(sealed.totalSupply),
            opensAt: Number(sealed.opensAt),
          },
    marketInfo:
      opened === null || p.opened === undefined
        ? null
        : {
            ...ref(p.opened),
            market: String(opened.market),
            creator: String(opened.creator),
            adapter: String(opened.adapter),
            stake: String(opened.stake),
          },
    refunds: { count: refunds.length, paid: sum(refunds, "paid") },
    creatorFeesForwarded: sum(fees, "amount"),
    recentMints,
  };
}

/** Rune items for the activity feed: etches, mint-outs and perp market openings. */
export function runeActivity(db: Db, cursor: Position | undefined, size: number) {
  const b = before(cursor, "e.");
  const rows = db
    .prepare<unknown[], RuneEventRow & { rune_name: string; symbol: string; mint_cap: string }>(
      `SELECT e.*, r.name AS rune_name, r.symbol, r.mint_cap FROM rune_events e
       JOIN runes r ON r.id = e.rune_id
       WHERE (e.name IN ('Etched', 'MarketOpened')
          OR (e.name = 'Minted' AND json_extract(e.data, '$.totalMinted') = r.mint_cap))${b.sql}
       ORDER BY e.block DESC, e.log_index DESC LIMIT ?`,
    )
    .all(...b.params, size + 1);
  return rows.map((row) => {
    const d = data(row);
    const rune = { runeId: row.rune_id, name: row.rune_name, symbol: row.symbol };
    const base = { block: row.block, time: row.time, txHash: row.tx, logIndex: row.log_index };
    let view: Record<string, unknown>;
    if (row.name === "Etched") {
      view = {
        kind: "etch",
        market: null,
        ...base,
        ...rune,
        etcher: String(d.etcher),
        token: String(d.token),
        pool: String(d.pool),
      };
    } else if (row.name === "Minted") {
      view = { kind: "mintOut", market: null, ...base, ...rune, minter: String(d.minter), mints: row.mint_cap };
    } else {
      view = { kind: "perpOpen", market: String(d.market), ...base, ...rune, pool: String(d.pool) };
    }
    return { block: row.block, log_index: row.log_index, view };
  });
}
