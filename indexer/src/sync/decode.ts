import type { Hash } from "viem";

/** A log decoded with one of the generated ABIs. */
export interface DecodedLog {
  address: string;
  blockNumber: bigint;
  blockHash: Hash;
  transactionHash: Hash;
  logIndex: number;
  eventName: string;
  args: Record<string, unknown>;
}

export interface PoolRow {
  address: string;
  token: string;
  registered_at: number;
  block: number;
  log_index: number;
  time: number;
  tx: string;
}

export interface MarketRow {
  address: string;
  pool: string;
  token: string;
  adapter: string;
  tier: number;
  creator: string;
  max_open_interest: string;
  stake: string;
  withdrawal_window: number;
  block: number;
  log_index: number;
  time: number;
  tx: string;
}

export interface Replacement {
  pool: string;
  oldMarket: string;
  newMarket: string;
}

/** A market's wind-down, as WindDownStarted reports it. */
export interface WindDown {
  market: string;
  startedAt: number;
  closeExpiredOpensAt: number;
}

export interface EventRow {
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

export interface TradeRow {
  block: number;
  log_index: number;
  time: number;
  tx: string;
  market: string;
  account: string;
  kind: "trade" | "liquidation" | "expiry";
  size_delta: string;
  new_size: string;
  entry_price: string;
  fill_price: string;
  notional: string;
  realized_pnl: string;
  trading_fee: string;
  skew_fee: string;
}

export interface PriceRow {
  block: number;
  log_index: number;
  market: string;
  price_time: number;
  raw_price: string;
  price: string;
  clamped: number;
}

/** A rune, as its Etched event reports it. */
export interface RuneRow {
  id: number;
  name: string;
  symbol: string;
  token: string;
  pool: string;
  etcher: string;
  amount_per_mint: string;
  mint_price: string;
  mint_cap: string;
  mint_start: string;
  mint_end: string;
  premine_bps: number;
  max_mints_per_wallet: string;
  block: number;
  log_index: number;
  time: number;
  tx: string;
}

/** One of the rune launcher's events: Etched, Minted, Sealed, Refunded, MarketOpened, CreatorFeesForwarded. */
export interface RuneEventRow {
  block: number;
  log_index: number;
  time: number;
  tx: string;
  rune_id: number;
  name: string;
  /** The minter, the refunded holder, or the etcher, where the event names one. */
  account: string | null;
  data: string;
}

export interface BlockBatch {
  number: bigint;
  hash: string;
  parentHash: string;
  time: number;
  pools: PoolRow[];
  markets: MarketRow[];
  replacements: Replacement[];
  windDowns: WindDown[];
  events: EventRow[];
  trades: TradeRow[];
  prices: PriceRow[];
  runes: RuneRow[];
  runeEvents: RuneEventRow[];
  /** Markets whose state changed in this block. */
  touchedMarkets: Set<string>;
  /** Accounts whose margin or position may have changed, per market. */
  touchedAccounts: Map<string, Set<string>>;
}

/** size (1e18) x price (1e18) / 1e30 = USDC (1e6), as the contracts compute notional. */
export const NOTIONAL_SCALE = 10n ** 30n;

/** Event name to its type in an account's history. */
const ACCOUNT_TYPES: Record<string, string> = {
  PositionChanged: "trade",
  Liquidated: "liquidation",
  FundingSettled: "funding",
  MarginDeposited: "marginDeposit",
  MarginWithdrawn: "marginWithdraw",
  LiquidityDeposited: "lpDeposit",
  WithdrawalRequested: "lpWithdrawRequest",
  LiquidityWithdrawn: "lpWithdraw",
  HaircutApplied: "haircut",
  BadDebt: "badDebt",
};

/** Event name to its type among a vault's flows. */
const VAULT_TYPES: Record<string, string> = {
  LiquidityDeposited: "lpDeposit",
  WithdrawalRequested: "lpWithdrawRequest",
  LiquidityWithdrawn: "lpWithdraw",
  CreatorStakeDeposited: "stakeDeposit",
  StakeWithdrawalRequested: "stakeWithdrawRequest",
  CreatorStakeWithdrawn: "stakeWithdraw",
  TradingFeeDistributed: "feeDistribution",
  InsuranceUsed: "insuranceUsed",
  LiquidityRemainderToInsurance: "remainderToInsurance",
  StakeCoveredLiquidity: "stakeCoveredLiquidity",
  BadDebt: "badDebt",
  HaircutApplied: "haircut",
  TreasuryClaimed: "treasuryClaim",
  CreatorFeesClaimed: "creatorFeesClaim",
  SharesWrittenOff: "sharesWrittenOff",
};

/** Events whose account's margin or position the snapshot must re-read. */
const ACCOUNT_STATE_EVENTS = new Set([
  "PositionChanged",
  "Liquidated",
  "FundingSettled",
  "MarginDeposited",
  "MarginWithdrawn",
  "HaircutApplied",
  "BadDebt",
]);

function lower(value: unknown): string {
  return String(value).toLowerCase();
}

function big(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  throw new TypeError(`expected an integer, got ${typeof value}`);
}

function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/** Event fields in API units: integers as decimal strings, addresses lowercase. */
export function serializeArgs(args: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "bigint") out[key] = value.toString();
    else if (typeof value === "boolean" || typeof value === "number") out[key] = value;
    else out[key] = lower(value);
  }
  return out;
}

function accountOf(name: string, args: Record<string, unknown>): string | null {
  if (name === "LiquidityDeposited" || name === "WithdrawalRequested" || name === "LiquidityWithdrawn") {
    return lower(args.provider);
  }
  return args.account === undefined ? null : lower(args.account);
}

/**
 * Turns one block's logs (all from one fork, any order) into rows. `adapterMarket` maps each
 * known adapter to its market, including adapters launched earlier in this block.
 */
export function buildBatch(
  header: { number: bigint; hash: string; parentHash: string; time: number },
  logs: DecodedLog[],
  factory: string,
  adapterMarket: Map<string, string>,
  runeLauncher?: string,
): BlockBatch {
  const batch: BlockBatch = {
    number: header.number,
    hash: header.hash,
    parentHash: header.parentHash,
    time: header.time,
    pools: [],
    markets: [],
    replacements: [],
    windDowns: [],
    events: [],
    trades: [],
    prices: [],
    runes: [],
    runeEvents: [],
    touchedMarkets: new Set(),
    touchedAccounts: new Map(),
  };
  const block = Number(header.number);
  const sorted = [...logs].sort((a, b) => a.logIndex - b.logIndex);
  const touch = (market: string, account: string | null) => {
    batch.touchedMarkets.add(market);
    if (account === null) return;
    let set = batch.touchedAccounts.get(market);
    if (set === undefined) batch.touchedAccounts.set(market, (set = new Set()));
    set.add(account);
  };

  // An adapter emits its first price in its constructor, before the factory's MarketCreated
  // in the same transaction: map this block's new adapters before reading any log.
  for (const log of sorted) {
    if (log.address.toLowerCase() === factory && log.eventName === "MarketCreated") {
      adapterMarket.set(lower(log.args.adapter), lower(log.args.market));
    }
  }

  for (const log of sorted) {
    const address = log.address.toLowerCase();
    const { args, eventName: name } = log;
    const base = { block, log_index: log.logIndex, time: header.time, tx: log.transactionHash.toLowerCase() };

    if (runeLauncher !== undefined && address === runeLauncher) {
      addRuneLog(batch, base, name, args);
      continue;
    }

    if (address === factory) {
      if (name === "PoolRegistered") {
        batch.pools.push({
          ...base,
          address: lower(args.pool),
          token: lower(args.token),
          registered_at: Number(big(args.registeredAt)),
        });
      } else if (name === "MarketCreated") {
        const market = lower(args.market);
        batch.markets.push({
          ...base,
          address: market,
          pool: lower(args.pool),
          token: lower(args.token),
          adapter: lower(args.adapter),
          tier: Number(args.tier),
          creator: lower(args.creator),
          max_open_interest: big(args.maxOpenInterest).toString(),
          stake: big(args.stake).toString(),
          withdrawal_window: 0,
        });
        touch(market, null);
      } else if (name === "MarketReplaced") {
        batch.replacements.push({
          pool: lower(args.pool),
          oldMarket: lower(args.oldMarket),
          newMarket: lower(args.newMarket),
        });
      }
      continue;
    }

    if (name === "PriceUpdated") {
      const market = adapterMarket.get(address);
      if (market === undefined) continue;
      batch.prices.push({
        block,
        log_index: log.logIndex,
        market,
        price_time: Number(big(args.priceTime)),
        raw_price: big(args.rawPrice).toString(),
        price: big(args.acceptedPrice).toString(),
        clamped: args.clamped === true ? 1 : 0,
      });
      touch(market, null);
      continue;
    }

    const market = address;
    const account = accountOf(name, args);
    batch.events.push({
      ...base,
      market,
      name,
      account,
      account_type: ACCOUNT_TYPES[name] ?? null,
      vault_type: VAULT_TYPES[name] ?? null,
      data: JSON.stringify(serializeArgs(args)),
    });
    touch(market, ACCOUNT_STATE_EVENTS.has(name) ? account : null);

    if (name === "PositionChanged") {
      const sizeDelta = big(args.sizeDelta);
      const fill = big(args.fillPrice);
      batch.trades.push({
        ...base,
        market,
        account: lower(args.account),
        kind: "trade",
        size_delta: sizeDelta.toString(),
        new_size: big(args.newSize).toString(),
        entry_price: big(args.entryPrice).toString(),
        fill_price: fill.toString(),
        notional: ((abs(sizeDelta) * fill) / NOTIONAL_SCALE).toString(),
        realized_pnl: big(args.realizedPnl).toString(),
        trading_fee: big(args.tradingFee).toString(),
        skew_fee: big(args.skewFee).toString(),
      });
    } else if (name === "Liquidated") {
      // A liquidation emits PositionChanged first, in the same transaction, for the same
      // account: that trade is the liquidation's fill, listed once in history as the
      // liquidation.
      const fill = pairFill(batch, base.tx, market, lower(args.account), "liquidation");
      if (fill !== undefined) fill.event.account_type = null;
    } else if (name === "PositionExpired") {
      // closeExpired emits PositionChanged just before PositionExpired, in the same
      // transaction: that trade is the expiry close, listed once in history as the expiry,
      // with its fill and the caller who closed it.
      const expired = batch.events.at(-1) as EventRow;
      const fill = pairFill(batch, base.tx, market, lower(args.account), "expiry");
      if (fill === undefined) {
        expired.account_type = "expiry";
      } else {
        fill.event.account_type = "expiry";
        fill.event.data = JSON.stringify({ ...(JSON.parse(fill.event.data) as object), caller: lower(args.caller) });
      }
    } else if (name === "WindDownStarted") {
      batch.windDowns.push({
        market,
        startedAt: Number(big(args.startedAt)),
        closeExpiredOpensAt: Number(big(args.closeExpiredOpensAt)),
      });
    }
  }
  return batch;
}

/** The rune launcher's events this indexer keeps. */
export const RUNE_EVENTS = new Set([
  "Etched",
  "Minted",
  "Sealed",
  "Refunded",
  "MarketOpened",
  "CreatorFeesForwarded",
]);

/** The account a rune event is about: the minter, the refunded holder, or the etcher. */
function runeAccount(name: string, args: Record<string, unknown>): string | null {
  if (name === "Minted") return lower(args.minter);
  if (name === "Refunded") return lower(args.account);
  if (name === "Etched" || name === "CreatorFeesForwarded") return lower(args.etcher);
  return null;
}

/** Adds one rune launcher log to the batch: every event as a row, and Etched as the rune too. */
function addRuneLog(
  batch: BlockBatch,
  base: { block: number; log_index: number; time: number; tx: string },
  name: string,
  args: Record<string, unknown>,
): void {
  if (!RUNE_EVENTS.has(name)) return;
  const runeId = Number(big(args.runeId));
  if (name === "Etched") {
    const t = args.terms as Record<string, unknown>;
    batch.runes.push({
      ...base,
      id: runeId,
      name: String(args.name),
      symbol: String(args.symbol),
      token: lower(args.token),
      pool: lower(args.pool),
      etcher: lower(args.etcher),
      amount_per_mint: big(t.amountPerMint).toString(),
      mint_price: big(t.mintPrice).toString(),
      mint_cap: big(t.mintCap).toString(),
      mint_start: big(t.mintStart).toString(),
      mint_end: big(t.mintEnd).toString(),
      premine_bps: Number(t.premineBps),
      max_mints_per_wallet: big(t.maxMintsPerWallet).toString(),
    });
  }
  // The name and symbol are the rune's own fields; its terms are a nested tuple.
  const { terms: _terms, ...flat } = args;
  void _terms;
  batch.runeEvents.push({
    ...base,
    rune_id: runeId,
    name,
    account: runeAccount(name, args),
    data: JSON.stringify(serializeArgs(flat)),
  });
}

/**
 * Marks the latest plain trade of `account` in `market` and transaction `tx` as `kind`, and
 * returns it with its event row; undefined when there is none.
 */
function pairFill(
  batch: BlockBatch,
  tx: string,
  market: string,
  account: string,
  kind: "liquidation" | "expiry",
): { trade: TradeRow; event: EventRow } | undefined {
  for (let i = batch.trades.length - 1; i >= 0; i--) {
    const trade = batch.trades[i];
    if (trade === undefined) continue;
    if (trade.tx === tx && trade.market === market && trade.account === account && trade.kind === "trade") {
      const event = batch.events.find((e) => e.block === trade.block && e.log_index === trade.log_index);
      if (event === undefined) return undefined;
      trade.kind = kind;
      return { trade, event };
    }
  }
  return undefined;
}
