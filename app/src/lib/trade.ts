/**
 * Reads what a market's page needs from the chain: one market's price, caps, funding and
 * leverage from its own views, and its tier's preset numbers from the factory. Also the order
 * maths the page shows before the market simulates the trade itself.
 */
import type { Address, PublicClient } from "viem";
import { marketFactoryAbi, perpMarketAbi, poolTwapAdapterAbi, testUsdcAbi } from "@/generated/abis";
import type { PriceStatus, Tier } from "./indexer";
import { listMarkets, notionalUsdc, priceStatusOf, type MarketInfo } from "./markets";
import { windDownFrom } from "./windDown";

export const BPS = 10_000n;
const WAD = 10n ** 18n;

/** A tier's preset numbers, as `MarketFactory.tierParams` reports them. */
export interface TierParams {
  /** Whole multiple, e.g. 3n for 3x. */
  maxLeverage: bigint;
  maintenanceMarginBps: bigint;
  skewCapRatioBps: bigint;
  maxFundingBpsPerHour: bigint;
  maxSkewFeeBps: bigint;
  /** USDC. */
  minCreatorStake: bigint;
  liquidationTargetBps: bigint;
  /** Seconds. */
  minPoolAge: bigint;
  /** USDC it must cost to move the pool's price 2%. */
  minMoveCost: bigint;
  openInterestShareBps: bigint;
  moveCapBps: bigint;
}

export const TIER_INDEX: Record<Tier, number> = { guarded: 0, standard: 1 };
export const TIER_ORDER: readonly Tier[] = ["guarded", "standard"];

/** Both tiers' preset numbers, read from the factory: the app never types them in. */
export async function readTierParams(
  client: PublicClient,
  factory: Address,
): Promise<Record<Tier, TierParams>> {
  const [guarded, standard] = await Promise.all(
    TIER_ORDER.map((tier) =>
      client.readContract({
        address: factory,
        abi: marketFactoryAbi,
        functionName: "tierParams",
        args: [TIER_INDEX[tier]],
      }),
    ),
  );
  return { guarded: guarded!, standard: standard! };
}

export interface TradeMarket {
  info: MarketInfo;
  params: TierParams;
  active: boolean;
  price: bigint;
  /** UTC seconds the price refers to. */
  priceTime: bigint;
  priceStatus: PriceStatus;
  /** The entry reference (a short time-average); null while it cannot be read. */
  reference: bigint | null;
  /** Largest move one price update may make. */
  moveCapBps: bigint;
  longSize: bigint;
  shortSize: bigint;
  /** Open interest each side may reach, in USDC. */
  openInterestCap: bigint;
  skewCap: bigint;
  /** Per hour as a share of price, 1e18 = 100%; positive when longs pay. */
  fundingRate: bigint;
  maxLeverageBps: { long: bigint; short: bigint };
  /** Share of a winner's profit paid now, 1e18 = in full. */
  haircutRatio: bigint;
  tradingFeeBps: bigint;
  /** Smallest position, in USDC notional. */
  minPositionNotional: bigint;
  /**
   * When anyone may close the positions left (UTC seconds), or null while the market is not
   * winding down. A winding-down market is close-only.
   */
  windDownOpensAt: bigint | null;
}

/** The factory's market at `address` with its live trading figures; null if it never launched one there. */
export async function readTradeMarket(
  client: PublicClient,
  factory: Address,
  address: Address,
): Promise<TradeMarket | null> {
  const listed = await listMarkets(client, factory);
  const entry = listed.find((m) => m.ok && m.info.address.toLowerCase() === address.toLowerCase());
  if (!entry?.ok) {
    if (listed.some((m) => !m.ok && m.address.toLowerCase() === address.toLowerCase())) {
      throw new Error("This market could not be read just now.");
    }
    return null;
  }
  const info = entry.info;
  const market = { address: info.address, abi: perpMarketAbi } as const;
  const adapter = { address: info.adapter, abi: poolTwapAdapterAbi } as const;
  const source = await client.readContract({ ...market, functionName: "source" });
  const [
    params,
    current,
    price,
    priceTime,
    status,
    [referenceOk, reference],
    moveCapBps,
    longSize,
    shortSize,
    openInterestCap,
    skewCap,
    fundingRate,
    maxLong,
    maxShort,
    haircutRatio,
    tradingFeeBps,
    minPositionNotional,
    windDownOpensAt,
  ] = await Promise.all([
    client.readContract({
      address: factory,
      abi: marketFactoryAbi,
      functionName: "tierParams",
      args: [TIER_INDEX[info.tier]],
    }),
    client.readContract({
      address: factory,
      abi: marketFactoryAbi,
      functionName: "marketOf",
      args: [info.pool],
    }),
    client.readContract({ ...adapter, functionName: "lastPrice" }),
    client.readContract({ ...adapter, functionName: "lastUpdatedAt" }),
    client.readContract({ ...adapter, functionName: "status" }),
    client.readContract({ ...adapter, functionName: "entryReference", args: [source] }),
    client.readContract({ ...adapter, functionName: "moveCapBps" }),
    client.readContract({ ...market, functionName: "longSize" }),
    client.readContract({ ...market, functionName: "shortSize" }),
    client.readContract({ ...market, functionName: "openInterestCap" }),
    client.readContract({ ...market, functionName: "skewCap" }),
    client.readContract({ ...market, functionName: "fundingRate" }),
    client.readContract({ ...market, functionName: "maxLeverageBps", args: [true] }),
    client.readContract({ ...market, functionName: "maxLeverageBps", args: [false] }),
    client.readContract({ ...market, functionName: "haircutRatio" }),
    client.readContract({ ...market, functionName: "TRADING_FEE_BPS" }),
    client.readContract({ ...market, functionName: "MIN_POSITION_NOTIONAL" }),
    client.readContract({ ...market, functionName: "closeExpiredOpensAt" }),
  ]);
  return {
    info,
    params,
    active: current.toLowerCase() === info.address.toLowerCase(),
    price,
    priceTime,
    priceStatus: priceStatusOf(status),
    reference: referenceOk ? reference : null,
    moveCapBps,
    longSize,
    shortSize,
    openInterestCap,
    skewCap,
    fundingRate,
    maxLeverageBps: { long: maxLong, short: maxShort },
    haircutRatio,
    tradingFeeBps,
    minPositionNotional,
    windDownOpensAt: windDownFrom(windDownOpensAt),
  };
}

/** Whether `account` backs this market (creator or liquidity provider), so it cannot trade it. */
export async function readIsBacker(
  client: PublicClient,
  market: TradeMarket,
  account: Address,
): Promise<boolean> {
  if (market.info.creator.toLowerCase() === account.toLowerCase()) return true;
  return client.readContract({
    address: market.info.address,
    abi: perpMarketAbi,
    functionName: "isBacker",
    args: [account],
  });
}

/**
 * The price a buy or sell fills at as the market computes it: the worse for the trader of the
 * mark and the entry reference, or the mark while the reference cannot be read.
 */
export function expectedFill(buy: boolean, mark: bigint, reference: bigint | null): bigint {
  if (reference === null) return mark;
  if (buy) return mark > reference ? mark : reference;
  return mark < reference ? mark : reference;
}

/** The limit a trade is sent with: `price` moved against the trader by `slippageBps`. */
export function limitPrice(buy: boolean, price: bigint, slippageBps: bigint): bigint {
  return buy ? (price * (BPS + slippageBps) + BPS - 1n) / BPS : (price * (BPS - slippageBps)) / BPS;
}

/** Margin, in USDC, a position of `notional` needs at `leverageBps` (10,000 = 1x), rounded up. */
export function marginFor(notional: bigint, leverageBps: bigint): bigint {
  return (notional * BPS + leverageBps - 1n) / leverageBps;
}

/** Trading fee on `size` at `price`, rounded up as the market charges it. */
export function tradingFeeFor(size: bigint, price: bigint, feeBps: bigint): bigint {
  const abs = size < 0n ? -size : size;
  const notional = abs * price;
  const scale = WAD * 10n ** 12n * BPS;
  return (notional * feeBps + scale - 1n) / scale;
}

export interface PositionAfter {
  size: bigint;
  entryPrice: bigint;
  margin: bigint;
}

/**
 * The position a trade of `delta` leaves, as the market books it: PnL realized on the reduced
 * part, the entry averaged on an increase or reset on a flip, fees and funding taken from margin.
 */
export function positionAfter(
  before: { size: bigint; entryPrice: bigint; margin: bigint; pendingFunding: bigint },
  delta: bigint,
  fill: { fillPrice: bigint; realizedPnl: bigint; profitPaid: bigint; fees: bigint },
): PositionAfter {
  const s0 = before.size;
  const s1 = s0 + delta;
  const buy = delta > 0n;
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const reduce = s0 !== 0n && s0 > 0n !== buy ? (abs(delta) < abs(s0) ? abs(delta) : abs(s0)) : 0n;
  const open = abs(delta) - reduce;

  let entryPrice = before.entryPrice;
  if (s1 === 0n) entryPrice = 0n;
  else if (open === 0n) entryPrice = before.entryPrice;
  else if (s0 === 0n || reduce > 0n) entryPrice = fill.fillPrice;
  else {
    // Rounded against the trader, as the market does: up for a long, down for a short.
    const num = abs(s0) * before.entryPrice + open * fill.fillPrice;
    const total = abs(s0) + open;
    entryPrice = s0 > 0n ? (num + total - 1n) / total : num / total;
  }

  const pnl = fill.realizedPnl > 0n ? fill.profitPaid : fill.realizedPnl;
  let margin = before.margin - before.pendingFunding + pnl - fill.fees;
  if (margin < 0n) margin = 0n;
  return { size: s1, entryPrice, margin };
}

/** Leverage, in basis points, of `size` at `price` on `margin`; null without margin. */
export function leverageOf(size: bigint, price: bigint, margin: bigint): bigint | null {
  if (margin <= 0n) return null;
  const abs = size < 0n ? -size : size;
  return (notionalUsdc(abs, price) * BPS) / margin;
}

/** USDC value of `abs` tokens at `price`, rounded up, as the market values skew and margin. */
function notionalUp(abs: bigint, price: bigint): bigint {
  const scale = 10n ** 30n;
  return (abs * price + scale - 1n) / scale;
}

/** Fee for widening the skew from `fromN` to `toN` (USDC notional), as the market charges it. */
export function skewFeeFor(fromN: bigint, toN: bigint, skewCap: bigint, maxFeeBps: bigint): bigint {
  if (toN <= fromN || skewCap === 0n) return 0n;
  const den = 2n * skewCap * BPS;
  return ((toN - fromN) * ((toN + fromN) * maxFeeBps) + den - 1n) / den;
}

/** Largest leverage, in bps, for the crowded side at `skewN`, stepped down to 1x at the cap. */
function crowdedLeverageBps(maxLeverage: bigint, skewN: bigint, skewCap: bigint): bigint {
  if (skewCap === 0n || skewN >= skewCap) return BPS;
  const stepDown = ((maxLeverage - 1n) * BPS * skewN + skewCap - 1n) / skewCap;
  return maxLeverage * BPS - stepDown;
}

/** What the market's opening check asks of a trade, worked out from the market's own rules. */
export interface MarginRule {
  /** Initial margin for the position after the trade, at the leverage the skew then allows. */
  required: bigint;
  tradingFee: bigint;
  skewFee: bigint;
  /** Loss the new position shows at once, at the price worse for its holder. */
  entryLoss: bigint;
}

/**
 * The market's initial-margin check for a trade of `delta` filled at `fill`, as PerpMarket does
 * it: the leverage comes from the skew after the trade, so the side a trade crowds gets less
 * than the side's limit before it; the position is valued at the higher of mark and fill; fees
 * and the loss at the worse price come out of the margin first.
 */
export function marginRule(
  market: TradeMarket,
  before: { size: bigint; entryPrice: bigint },
  delta: bigint,
  fill: bigint,
): MarginRule {
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const mark = market.price;
  const s0 = before.size;
  const s1 = s0 + delta;
  let longs = market.longSize - (s0 > 0n ? s0 : 0n) + (s1 > 0n ? s1 : 0n);
  let shorts = market.shortSize - (s0 < 0n ? -s0 : 0n) + (s1 < 0n ? -s1 : 0n);
  if (longs < 0n) longs = 0n;
  if (shorts < 0n) shorts = 0n;
  const skewBefore = market.longSize - market.shortSize;
  const skewAfter = longs - shorts;
  const toN = notionalUp(abs(skewAfter), mark);
  const sameSide = skewBefore === 0n || skewBefore > 0n === skewAfter > 0n;
  const fromN = sameSide ? notionalUp(abs(skewBefore), mark) : 0n;
  const skewFee = skewFeeFor(fromN, toN, market.skewCap, market.params.maxSkewFeeBps);
  const tradingFee = tradingFeeFor(delta, fill, market.tradingFeeBps);

  const full = market.params.maxLeverage * BPS;
  const crowded = s1 !== 0n && skewAfter !== 0n && skewAfter > 0n === s1 > 0n;
  const leverage = crowded
    ? crowdedLeverageBps(market.params.maxLeverage, toN, market.skewCap)
    : full;
  const valuedAt = fill > mark ? fill : mark;
  const required = s1 === 0n ? 0n : marginFor(notionalUp(abs(s1), valuedAt), leverage);

  let entryLoss = 0n;
  if (s1 !== 0n) {
    const entry = positionAfter({ ...before, margin: 0n, pendingFunding: 0n }, delta, {
      fillPrice: fill,
      realizedPnl: 0n,
      profitPaid: 0n,
      fees: 0n,
    }).entryPrice;
    const ref = market.reference ?? mark;
    const worse = s1 > 0n ? (mark < ref ? mark : ref) : mark > ref ? mark : ref;
    const losing = s1 > 0n ? worse < entry : worse > entry;
    if (losing) entryLoss = notionalUp(abs(s1), abs(entry - worse));
  }
  return { required, tradingFee, skewFee, entryLoss };
}

/**
 * The market's answer to a simulated trade: it would go through, or it lacks margin, with the
 * initial margin it asks and what the account has towards it after fees (both from the
 * market's own InsufficientMargin error).
 */
export type TradeCheck<R = unknown> =
  { ok: true; result: R } | { ok: false; required: bigint; available: bigint };

/** Extra margin suggested over what the market asks, for a price that moves before the trade. */
export const MARGIN_BUFFER_BPS = 200n;
/** Suggested margin is rounded up to whole cents. */
const CENT = 10_000n;

/**
 * Margin to add so the market accepts a trade, with a small buffer. `check` is the market's own
 * simulation when there is one: its InsufficientMargin error names the initial margin it asks
 * after the trade and, when the account's margin covers the fees, exactly what counts towards
 * it. Otherwise the fees and entry loss come from `rule`. `chosen` is the margin the leverage the
 * trader picked asks; the larger of it and the market's applies. `margin` is what the account
 * holds now, after funding owed.
 */
export function marginToAdd({
  rule,
  check,
  chosen,
  margin,
}: {
  rule: MarginRule;
  check: TradeCheck | null;
  chosen: bigint;
  margin: bigint;
}): bigint {
  const fees = rule.tradingFee + rule.skewFee;
  const held = margin > 0n ? margin : 0n;
  let required = rule.required > chosen ? rule.required : chosen;
  let short: bigint;
  if (check?.ok) {
    // The market accepts it as it stands: only a lower leverage the trader picked asks more.
    required = chosen;
    short = chosen + fees + rule.entryLoss - held;
  } else if (check) {
    if (check.required > required) required = check.required;
    // Without a margin covering the fees the market reports nothing towards the requirement.
    short =
      check.available > 0n ? required - check.available : required + fees + rule.entryLoss - held;
  } else {
    short = required + fees + rule.entryLoss - held;
  }
  if (short <= 0n) return 0n;
  const buffered = short + ((required + fees) * MARGIN_BUFFER_BPS + BPS - 1n) / BPS;
  return ((buffered + CENT - 1n) / CENT) * CENT;
}

/** What an order's steps change, as the chain holds it now. */
export interface OrderProgress {
  /** What the market may take of the account's margin token. */
  allowance: bigint;
  /** The account's margin in the market. */
  margin: bigint;
  /** The account's position size in the market, signed. */
  size: bigint;
}

/**
 * Reads what an order's steps change, so a step tried again after a failure can tell whether it
 * already went through and is not sent twice.
 */
export async function readOrderProgress(
  client: PublicClient,
  market: Address,
  usdc: Address,
  account: Address,
): Promise<OrderProgress> {
  const [allowance, margin, [size]] = await Promise.all([
    client.readContract({
      address: usdc,
      abi: testUsdcAbi,
      functionName: "allowance",
      args: [account, market],
    }),
    client.readContract({
      address: market,
      abi: perpMarketAbi,
      functionName: "margin",
      args: [account],
    }),
    client.readContract({
      address: market,
      abi: perpMarketAbi,
      functionName: "positions",
      args: [account],
    }),
  ]);
  return { allowance, margin, size };
}
