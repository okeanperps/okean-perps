import type { Db } from "../db/db.js";
import { runeActivity } from "./runes.js";
import type { MarketSnapshotRow } from "../sync/snapshots.js";
import {
  abs,
  ApiError,
  before,
  eventRef,
  notional,
  ONE,
  page,
  priceStatusName,
  tierName,
  type Position,
} from "./format.js";

const DAY = 86_400;

interface MarketRow {
  address: string;
  pool: string;
  token: string;
  adapter: string;
  tier: number;
  creator: string;
  max_open_interest: string;
  withdrawal_window: number;
  block: number;
  log_index: number;
  time: number;
  tx: string;
  replaced_by: string | null;
  wind_down_started_at: number | null;
  close_expired_opens_at: number | null;
}

interface EventRow {
  block: number;
  log_index: number;
  time: number;
  tx: string;
  market: string;
  name: string;
  account: string | null;
  account_type: string | null;
  vault_type: string | null;
  data: string;
}

interface TradeRow {
  block: number;
  log_index: number;
  time: number;
  tx: string;
  market: string;
  account: string;
  kind: string;
  size_delta: string;
  new_size: string;
  entry_price: string;
  fill_price: string;
  notional: string;
  realized_pnl: string;
  trading_fee: string;
  skew_fee: string;
}

type Data = Record<string, string | number | boolean>;

function data(row: { data: string }): Data {
  return JSON.parse(row.data) as Data;
}

function field(d: Data, key: string): bigint {
  const value = d[key];
  return typeof value === "string" || typeof value === "number" ? BigInt(value) : 0n;
}

export function latestSnapshot(db: Db, market: string, at?: number): MarketSnapshotRow | undefined {
  return db
    .prepare<[string, number], MarketSnapshotRow>(
      "SELECT * FROM market_snapshots WHERE market = ? AND block <= ? ORDER BY block DESC LIMIT 1",
    )
    .get(market, at ?? Number.MAX_SAFE_INTEGER);
}

function shareValue(snap: MarketSnapshotRow): bigint {
  const shares = BigInt(snap.total_shares);
  if (shares === 0n) return ONE;
  const nav = BigInt(snap.nav_for_withdrawal ?? snap.lp_assets);
  return (nav * ONE) / shares;
}

export function marketStats(db: Db, market: string, indexedTime: number) {
  const snap = latestSnapshot(db, market);
  if (snap === undefined) return null;
  const price = BigInt(snap.price);
  const longSize = BigInt(snap.long_size);
  const shortSize = BigInt(snap.short_size);
  const skew = longSize - shortSize;

  const then = db
    .prepare<[string, number], { price: string }>(
      `SELECT price FROM price_updates WHERE market = ? AND price_time <= ?
       ORDER BY price_time DESC, block DESC, log_index DESC LIMIT 1`,
    )
    .get(market, indexedTime - DAY);
  const thenPrice = then === undefined ? 0n : BigInt(then.price);

  const recent = db
    .prepare<[string, number], { notional: string }>("SELECT notional FROM trades WHERE market = ? AND time > ?")
    .all(market, indexedTime - DAY);
  const volume = recent.reduce((sum, row) => sum + BigInt(row.notional), 0n);

  return {
    price: snap.price,
    priceTime: snap.price_time,
    priceStatus: priceStatusName(snap.price_status),
    priceChange24h: thenPrice === 0n ? null : (((price - thenPrice) * ONE) / thenPrice).toString(),
    longSize: snap.long_size,
    shortSize: snap.short_size,
    longOpenInterest: notional(longSize, price).toString(),
    shortOpenInterest: notional(shortSize, price).toString(),
    openInterestCap: snap.open_interest_cap ?? "0",
    skew: skew.toString(),
    skewNotional: notional(abs(skew), price).toString(),
    skewCap: snap.skew_cap ?? "0",
    fundingRatePerHour: snap.funding_rate,
    volume24h: volume.toString(),
    trades24h: recent.length,
    vaultSize: snap.backing,
    creatorStake: snap.creator_stake,
    liquidity: snap.lp_assets,
    shareValue: shareValue(snap).toString(),
    insurance: snap.insurance,
    insuranceTarget: snap.insurance_target ?? "0",
    badDebt: snap.bad_debt,
    haircutRatio: snap.haircut_ratio ?? ONE.toString(),
    asOf: snap.time,
  };
}

/** The market's wind-down, null before its creator has started one. */
function windDownView(row: MarketRow, indexedTime: number) {
  if (row.wind_down_started_at === null || row.close_expired_opens_at === null) return null;
  return {
    startedAt: row.wind_down_started_at,
    closeExpiredOpensAt: row.close_expired_opens_at,
    closeExpiredOpen: indexedTime >= row.close_expired_opens_at,
  };
}

function marketView(db: Db, row: MarketRow, indexedTime: number) {
  return {
    address: row.address,
    pool: row.pool,
    token: row.token,
    adapter: row.adapter,
    tier: tierName(row.tier),
    creator: row.creator,
    maxOpenInterest: row.max_open_interest,
    createdAt: row.time,
    created: eventRef(row),
    replacedBy: row.replaced_by,
    active: row.replaced_by === null,
    windDown: windDownView(row, indexedTime),
    stats: marketStats(db, row.address, indexedTime),
  };
}

export function listMarkets(db: Db, active: boolean | undefined, indexedTime: number) {
  const where = active === undefined ? "" : active ? " WHERE replaced_by IS NULL" : " WHERE replaced_by IS NOT NULL";
  const rows = db
    .prepare<[], MarketRow>(`SELECT * FROM markets${where} ORDER BY block DESC, log_index DESC`)
    .all();
  return rows.map((row) => marketView(db, row, indexedTime));
}

export function getMarketRow(db: Db, market: string): MarketRow {
  const row = db.prepare<[string], MarketRow>("SELECT * FROM markets WHERE address = ?").get(market);
  if (row === undefined) throw new ApiError(404, "not_found", "no market at this address");
  return row;
}

export function getMarket(db: Db, market: string, indexedTime: number) {
  return marketView(db, getMarketRow(db, market), indexedTime);
}

function tradeView(row: TradeRow) {
  return {
    ...eventRef(row),
    market: row.market,
    account: row.account,
    kind: row.kind,
    sizeDelta: row.size_delta,
    newSize: row.new_size,
    entryPrice: row.entry_price,
    fillPrice: row.fill_price,
    notional: row.notional,
    realizedPnl: row.realized_pnl,
    tradingFee: row.trading_fee,
    skewFee: row.skew_fee,
  };
}

export function trades(db: Db, market: string, account: string | undefined, cursor: Position | undefined, size: number) {
  const b = before(cursor);
  const byAccount = account === undefined ? "" : " AND account = ?";
  const params = [market, ...(account === undefined ? [] : [account]), ...b.params, size + 1];
  const rows = db
    .prepare<unknown[], TradeRow>(
      `SELECT * FROM trades WHERE market = ?${byAccount}${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...params);
  const p = page(rows, size);
  return { trades: p.items.map(tradeView), nextCursor: p.nextCursor };
}

function liquidationView(row: EventRow) {
  const d = data(row);
  return {
    ...eventRef(row),
    market: row.market,
    account: String(d.account),
    liquidator: String(d.liquidator),
    sizeClosed: String(d.sizeClosed),
    sizeLeft: String(d.sizeLeft),
    partial: d.sizeLeft !== "0",
    price: String(d.price),
    realizedPnl: String(d.realizedPnl),
    fee: String(d.fee),
    bounty: String(d.bounty),
    insuranceBounty: String(d.insuranceBounty),
  };
}

export function liquidations(db: Db, market: string | undefined, cursor: Position | undefined, size: number) {
  const b = before(cursor);
  const byMarket = market === undefined ? "" : " AND market = ?";
  const params = [...(market === undefined ? [] : [market]), ...b.params, size + 1];
  const rows = db
    .prepare<unknown[], EventRow>(
      `SELECT * FROM events WHERE name = 'Liquidated'${byMarket}${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...params);
  const p = page(rows, size);
  return { liquidations: p.items.map(liquidationView), nextCursor: p.nextCursor };
}

export const CANDLE_INTERVALS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14_400,
  "1d": DAY,
};
export const MAX_POINTS = 1000;
const DEFAULT_POINTS = 200;

/** Bucket starts, aligned to UTC, from `from` to `to`, at most MAX_POINTS (latest kept). */
function buckets(step: number, from: number | undefined, to: number): { start: number; end: number } {
  const end = Math.floor(to / step) * step;
  let start = Math.floor((from ?? end - (DEFAULT_POINTS - 1) * step) / step) * step;
  if (start > end) throw new ApiError(400, "bad_request", "from must not be after to");
  if ((end - start) / step + 1 > MAX_POINTS) start = end - (MAX_POINTS - 1) * step;
  return { start, end };
}

export function candles(db: Db, market: string, step: number, from: number | undefined, to: number) {
  const { start, end } = buckets(step, from, to);
  const prices = db
    .prepare<[string, number, number], { price_time: number; price: string }>(
      `SELECT price_time, price FROM price_updates WHERE market = ? AND price_time >= ? AND price_time < ?
       ORDER BY price_time, block, log_index`,
    )
    .all(market, start, end + step);
  const seed = db
    .prepare<[string, number], { price: string }>(
      `SELECT price FROM price_updates WHERE market = ? AND price_time < ?
       ORDER BY price_time DESC, block DESC, log_index DESC LIMIT 1`,
    )
    .get(market, start);
  const fills = db
    .prepare<[string, number, number], { time: number; notional: string }>(
      "SELECT time, notional FROM trades WHERE market = ? AND time >= ? AND time < ?",
    )
    .all(market, start, end + step);

  const volume = new Map<number, { volume: bigint; trades: number }>();
  for (const fill of fills) {
    const t = Math.floor(fill.time / step) * step;
    const v = volume.get(t) ?? { volume: 0n, trades: 0 };
    v.volume += BigInt(fill.notional);
    v.trades++;
    volume.set(t, v);
  }

  const out = [];
  let close: bigint | undefined = seed === undefined ? undefined : BigInt(seed.price);
  let i = 0;
  for (let t = start; t <= end; t += step) {
    const inBucket: bigint[] = [];
    while (i < prices.length && (prices[i]?.price_time ?? Infinity) < t + step) {
      inBucket.push(BigInt(prices[i]?.price ?? "0"));
      i++;
    }
    const first = inBucket[0];
    if (first === undefined && close === undefined) continue;
    const open: bigint = first ?? (close as bigint);
    let high = open;
    let low = open;
    for (const p of inBucket) {
      if (p > high) high = p;
      if (p < low) low = p;
    }
    close = inBucket.at(-1) ?? open;
    const v = volume.get(t);
    out.push({
      time: t,
      open: open.toString(),
      high: high.toString(),
      low: low.toString(),
      close: close.toString(),
      volume: (v?.volume ?? 0n).toString(),
      trades: v?.trades ?? 0,
    });
  }
  return out;
}

function snapshotsBetween(db: Db, market: string, from: number, to: number): MarketSnapshotRow[] {
  return db
    .prepare<[string, number, number], MarketSnapshotRow>(
      "SELECT * FROM market_snapshots WHERE market = ? AND time >= ? AND time <= ? ORDER BY block",
    )
    .all(market, from, to);
}

export function funding(db: Db, market: string, from: number | undefined, to: number) {
  const rows = snapshotsBetween(db, market, from ?? to - 7 * DAY, to).slice(-MAX_POINTS);
  return rows.map((row) => ({
    time: row.time,
    fundingRatePerHour: row.funding_rate,
    longFundingIndex: row.long_funding_index,
    shortFundingIndex: row.short_funding_index,
  }));
}

export const VAULT_INTERVALS: Record<string, number> = { "1h": 3600, "1d": DAY };

export function vaultHistory(db: Db, market: string, step: number, from: number | undefined, to: number) {
  const { start, end } = buckets(step, from, to);
  const last = new Map<number, MarketSnapshotRow>();
  for (const row of snapshotsBetween(db, market, start, end + step - 1)) {
    last.set(Math.floor(row.time / step) * step, row);
  }
  return [...last.entries()].map(([time, row]) => ({
    time,
    vaultSize: row.backing,
    creatorStake: row.creator_stake,
    liquidity: row.lp_assets,
    totalShares: row.total_shares,
    shareValue: shareValue(row).toString(),
    insurance: row.insurance,
    badDebt: row.bad_debt,
  }));
}

export const VAULT_FLOW_TYPES = [
  "lpDeposit",
  "lpWithdrawRequest",
  "lpWithdraw",
  "stakeDeposit",
  "stakeWithdrawRequest",
  "stakeWithdraw",
  "feeDistribution",
  "insuranceUsed",
  "remainderToInsurance",
  "stakeCoveredLiquidity",
  "badDebt",
  "haircut",
  "treasuryClaim",
  "creatorFeesClaim",
  "sharesWrittenOff",
];

export function vaultFlows(db: Db, market: string, type: string | undefined, cursor: Position | undefined, size: number) {
  const b = before(cursor);
  const byType = type === undefined ? " AND vault_type IS NOT NULL" : " AND vault_type = ?";
  const params = [market, ...(type === undefined ? [] : [type]), ...b.params, size + 1];
  const rows = db
    .prepare<unknown[], EventRow>(
      `SELECT * FROM events WHERE market = ?${byType}${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...params);
  const p = page(rows, size);
  return {
    flows: p.items.map((row) => ({ ...eventRef(row), market: row.market, type: row.vault_type, data: data(row) })),
    nextCursor: p.nextCursor,
  };
}

interface PoolRow {
  address: string;
  token: string;
  registered_at: number;
  block: number;
  log_index: number;
  time: number;
  tx: string;
}

function poolView(db: Db, row: PoolRow) {
  const markets = db
    .prepare<[string], { address: string; replaced_by: string | null }>(
      "SELECT address, replaced_by FROM markets WHERE pool = ? ORDER BY block, log_index",
    )
    .all(row.address);
  const current = markets.filter((m) => m.replaced_by === null).at(-1);
  return {
    address: row.address,
    token: row.token,
    registeredAt: row.registered_at,
    registered: eventRef(row),
    market: current?.address ?? null,
    markets: markets.map((m) => m.address),
  };
}

export function listPools(db: Db) {
  return db
    .prepare<[], PoolRow>("SELECT * FROM pools ORDER BY block DESC, log_index DESC")
    .all()
    .map((row) => poolView(db, row));
}

export function getPool(db: Db, pool: string) {
  const row = db.prepare<[string], PoolRow>("SELECT * FROM pools WHERE address = ?").get(pool);
  if (row === undefined) throw new ApiError(404, "not_found", "no registered pool at this address");
  return poolView(db, row);
}

function sign(value: bigint): number {
  return value > 0n ? 1 : value < 0n ? -1 : 0;
}

export function positions(db: Db, account: string) {
  const rows = db
    .prepare<[string], TradeRow>("SELECT * FROM trades WHERE account = ? ORDER BY block, log_index")
    .all(account);
  const byMarket = new Map<string, TradeRow[]>();
  for (const row of rows) {
    const list = byMarket.get(row.market);
    if (list === undefined) byMarket.set(row.market, [row]);
    else list.push(row);
  }
  const events = db
    .prepare<[string], EventRow>(
      "SELECT * FROM events WHERE account = ? AND name IN ('Liquidated', 'FundingSettled') ORDER BY block, log_index",
    )
    .all(account);

  const out = [];
  for (const [market, list] of byMarket) {
    const last = list.at(-1);
    if (last === undefined || last.new_size === "0") continue;
    let opened = list[0] as TradeRow;
    let realized = 0n;
    let fees = 0n;
    for (const t of list) {
      const after = BigInt(t.new_size);
      const prior = after - BigInt(t.size_delta);
      if (prior === 0n || sign(prior) !== sign(after)) opened = t;
      realized += BigInt(t.realized_pnl);
      fees += BigInt(t.trading_fee) + BigInt(t.skew_fee);
    }
    let fundingPaid = 0n;
    for (const e of events) {
      if (e.market !== market) continue;
      const d = data(e);
      if (e.name === "Liquidated") fees += field(d, "fee");
      else fundingPaid += field(d, "owed");
    }
    const margin = db
      .prepare<[string, string], { margin: string; time: number }>(
        "SELECT margin, time FROM account_snapshots WHERE market = ? AND account = ? ORDER BY block DESC LIMIT 1",
      )
      .get(market, account);
    out.push({
      market,
      size: last.new_size,
      entryPrice: last.entry_price,
      margin: margin?.margin ?? "0",
      marginAsOf: margin?.time ?? last.time,
      realizedPnl: realized.toString(),
      feesPaid: fees.toString(),
      fundingPaid: fundingPaid.toString(),
      opened: eventRef(opened),
    });
  }
  return out;
}

export const ACCOUNT_EVENT_TYPES = [
  "trade",
  "liquidation",
  "expiry",
  "funding",
  "marginDeposit",
  "marginWithdraw",
  "lpDeposit",
  "lpWithdrawRequest",
  "lpWithdraw",
  "haircut",
  "badDebt",
];

export function history(
  db: Db,
  account: string,
  market: string | undefined,
  type: string | undefined,
  cursor: Position | undefined,
  size: number,
) {
  const b = before(cursor);
  const byMarket = market === undefined ? "" : " AND market = ?";
  const byType = type === undefined ? " AND account_type IS NOT NULL" : " AND account_type = ?";
  const params = [
    account,
    ...(market === undefined ? [] : [market]),
    ...(type === undefined ? [] : [type]),
    ...b.params,
    size + 1,
  ];
  const rows = db
    .prepare<unknown[], EventRow>(
      `SELECT * FROM events WHERE account = ?${byMarket}${byType}${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...params);
  const p = page(rows, size);
  return {
    events: p.items.map((row) => ({ ...eventRef(row), market: row.market, type: row.account_type, data: data(row) })),
    nextCursor: p.nextCursor,
  };
}

/**
 * LP shares and the pending request follow exactly from the vault's own events. A write-off
 * zeroes every balance in its market and voids every pending request: those shares can no
 * longer be redeemed.
 */
export function lpPositions(db: Db, account: string) {
  const rows = db
    .prepare<[string, string], EventRow>(
      `SELECT * FROM events WHERE (account = ?
       AND name IN ('LiquidityDeposited', 'WithdrawalRequested', 'LiquidityWithdrawn'))
       OR (name = 'SharesWrittenOff'
       AND market IN (SELECT market FROM events WHERE account = ? AND name = 'LiquidityDeposited'))
       ORDER BY block, log_index`,
    )
    .all(account, account);
  const state = new Map<
    string,
    { shares: bigint; deposited: bigint; withdrawn: bigint; request: { shares: bigint; availableAt: number } | null }
  >();
  for (const row of rows) {
    if (row.name === "SharesWrittenOff") {
      const s = state.get(row.market);
      if (s !== undefined) {
        s.shares = 0n;
        s.request = null;
      }
      continue;
    }
    const s = state.get(row.market) ?? { shares: 0n, deposited: 0n, withdrawn: 0n, request: null };
    const d = data(row);
    if (row.name === "LiquidityDeposited") {
      s.shares += field(d, "shares");
      s.deposited += field(d, "amount");
    } else if (row.name === "WithdrawalRequested") {
      s.request = { shares: field(d, "shares"), availableAt: Number(field(d, "availableAt")) };
    } else {
      const burned = field(d, "shares");
      s.shares -= burned;
      s.withdrawn += field(d, "amount");
      if (s.request !== null) {
        const left = s.request.shares - burned;
        s.request = left > 0n ? { ...s.request, shares: left } : null;
      }
    }
    state.set(row.market, s);
  }

  return [...state].map(([market, s]) => {
    const snap = latestSnapshot(db, market);
    const value = snap === undefined ? 0n : (s.shares * shareValue(snap)) / ONE;
    const window = getMarketRow(db, market).withdrawal_window;
    return {
      market,
      shares: s.shares.toString(),
      value: value.toString(),
      deposited: s.deposited.toString(),
      withdrawn: s.withdrawn.toString(),
      pendingWithdrawal:
        s.request === null
          ? null
          : {
              shares: s.request.shares.toString(),
              availableAt: s.request.availableAt,
              expiresAt: s.request.availableAt + window,
            },
    };
  });
}

/** /v1/activity paging: smaller pages than the other lists, as a live feed polls often. */
export const ACTIVITY_DEFAULT_LIMIT = 50;
export const ACTIVITY_MAX_LIMIT = 100;

type ActivityItem = Position & { view: Record<string, unknown> };

function activityBase(kind: string, row: { market: string; block: number; time: number; tx: string; log_index: number }) {
  return { kind, market: row.market, block: row.block, time: row.time, txHash: row.tx, logIndex: row.log_index };
}

/**
 * The newest launches, trades and liquidations across every market, and rune etches, mint-outs
 * and rune perp markets opening, newest first. A liquidation's own fill is listed once, as the
 * liquidation; expiry closes are not trades here.
 */
export function activity(db: Db, cursor: Position | undefined, size: number) {
  const b = before(cursor);
  const take = [...b.params, size + 1];
  const launches = db
    .prepare<unknown[], MarketRow>(
      `SELECT * FROM markets WHERE 1 = 1${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...take)
    .map(
      (row): ActivityItem => ({
        block: row.block,
        log_index: row.log_index,
        view: {
          ...activityBase("launch", { ...row, market: row.address }),
          token: row.token,
          pool: row.pool,
          tier: tierName(row.tier),
          creator: row.creator,
        },
      }),
    );
  const trades = db
    .prepare<unknown[], TradeRow>(
      `SELECT * FROM trades WHERE kind = 'trade'${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...take)
    .map(
      (row): ActivityItem => ({
        block: row.block,
        log_index: row.log_index,
        view: {
          ...activityBase("trade", row),
          account: row.account,
          sizeDelta: row.size_delta,
          price: row.fill_price,
          notional: row.notional,
        },
      }),
    );
  const liquidated = db
    .prepare<unknown[], EventRow>(
      `SELECT * FROM events WHERE name = 'Liquidated'${b.sql} ORDER BY block DESC, log_index DESC LIMIT ?`,
    )
    .all(...take)
    .map((row): ActivityItem => {
      const d = data(row);
      return {
        block: row.block,
        log_index: row.log_index,
        view: {
          ...activityBase("liquidation", row),
          account: String(d.account),
          liquidator: String(d.liquidator),
          sizeClosed: String(d.sizeClosed),
          price: String(d.price),
          fee: String(d.fee),
          bounty: String(d.bounty),
          insuranceBounty: String(d.insuranceBounty),
        },
      };
    });
  // Each source is newest first; the newest size + 1 of all of them, by (block, log index),
  // which no two rows share.
  const merged = [...launches, ...trades, ...liquidated, ...runeActivity(db, cursor, size)]
    .sort((x, y) => y.block - x.block || y.log_index - x.log_index)
    .slice(0, size + 1);
  const p = page(merged, size);
  return { activity: p.items.map((item) => item.view), next: p.nextCursor };
}

const FEE_PARTS = ["toVault", "toInsurance", "toTreasury", "toCreator"] as const;
type FeeParts = Record<(typeof FEE_PARTS)[number], bigint>;

interface Earnings extends FeeParts {
  creatorClaimed: bigint;
  last24h: FeeParts;
}

function noFees(): FeeParts {
  return { toVault: 0n, toInsurance: 0n, toTreasury: 0n, toCreator: 0n };
}

function earningsView(e: Earnings) {
  const parts = (f: FeeParts) => Object.fromEntries(FEE_PARTS.map((k) => [k, f[k].toString()]));
  return {
    ...parts(e),
    creatorClaimed: e.creatorClaimed.toString(),
    creatorUnclaimed: (e.toCreator - e.creatorClaimed).toString(),
    last24h: parts(e.last24h),
  };
}

/**
 * Trading fees per market, from TradingFeeDistributed (all time and the 24 hours to `now`) and
 * CreatorFeesClaimed, in margin-token units, with the sum over every market. Sorted by the
 * creator's share, largest first. Only `market` when given.
 */
function feeEarnings(db: Db, now: number, market?: string) {
  const markets = db
    .prepare<unknown[], MarketRow>(
      `SELECT * FROM markets${market === undefined ? "" : " WHERE address = ?"} ORDER BY block DESC, log_index DESC`,
    )
    .all(...(market === undefined ? [] : [market]));
  const by = new Map<string, Earnings>(markets.map((m) => [m.address, { ...noFees(), creatorClaimed: 0n, last24h: noFees() }]));
  const rows = db
    .prepare<unknown[], EventRow>(
      `SELECT * FROM events WHERE name IN ('TradingFeeDistributed', 'CreatorFeesClaimed')${
        market === undefined ? "" : " AND market = ?"
      }`,
    )
    .all(...(market === undefined ? [] : [market]));
  for (const row of rows) {
    const e = by.get(row.market);
    if (e === undefined) continue;
    const d = data(row);
    if (row.name === "CreatorFeesClaimed") {
      e.creatorClaimed += field(d, "amount");
      continue;
    }
    for (const k of FEE_PARTS) {
      e[k] += field(d, k);
      if (row.time > now - DAY) e.last24h[k] += field(d, k);
    }
  }
  const list = markets
    .map((m) => ({ row: m, e: by.get(m.address) as Earnings }))
    .sort((x, y) => (y.e.toCreator > x.e.toCreator ? 1 : y.e.toCreator < x.e.toCreator ? -1 : 0));
  const total: Earnings = { ...noFees(), creatorClaimed: 0n, last24h: noFees() };
  for (const { e } of list) {
    for (const k of FEE_PARTS) {
      total[k] += e[k];
      total.last24h[k] += e.last24h[k];
    }
    total.creatorClaimed += e.creatorClaimed;
  }
  return {
    markets: list.map(({ row, e }) => ({ market: row.address, token: row.token, creator: row.creator, ...earningsView(e) })),
    totals: earningsView(total),
  };
}

export function earnings(db: Db, now: number) {
  return feeEarnings(db, now);
}

export function marketEarnings(db: Db, market: string, now: number) {
  getMarketRow(db, market);
  return feeEarnings(db, now, market).markets[0];
}
