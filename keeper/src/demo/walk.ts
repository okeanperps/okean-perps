/**
 * The demo price walk, in pool ticks measured from the pool's starting price, positive when the
 * token's price in test dollars is above the start. One tick moves the price by 0.01%.
 *
 * Each round the walk pulls part of the way back to the start and adds a small random step,
 * so the price wanders around the start and never runs away. Every step stays well under the
 * price adapter's per-update cap, and the walk never leaves its bound.
 */

/** About +5% (1.0001^488 is 1.0500): the walk never goes further, whatever the pool. */
export const MAX_DRIFT_TICKS = 488;
/** The market factory and the price adapter read the pool's depth 2% (198 ticks) each side. */
export const DEPTH_BAND_TICKS = 198;
/** Kept between that depth band and the edge of the launch's liquidity. */
export const EDGE_MARGIN_TICKS = 12;
/** Largest step in one round: 0.3%. */
export const MAX_STEP_TICKS = 30;
/** A step is at most this fraction of the adapter's per-update cap. */
export const CAP_SHARE = 4;
/** Share of the distance back to the start covered each round. */
export const REVERSION = 0.1;

export interface WalkParams {
  /** Furthest the walk goes from the start, either way. */
  bound: number;
  /** Largest step in one round. */
  maxStep: number;
  /** Spread of the random part of a step. */
  stepSd: number;
  reversion: number;
}

/** The whole number of ticks that moves the price by at most `bps`. */
export function ticksWithin(bps: number): number {
  return Math.floor(Math.log(1 + bps / 10_000) / Math.log(1.0001));
}

/**
 * The walk for a pool whose launch liquidity spans `rangeTicks` each side of the start, priced
 * by an adapter whose per-update cap is `capBps`. The bound keeps the depth band the factory
 * and adapter read inside the launch's liquidity, so the pool never reads as thin.
 */
export function walkParams(capBps: number, rangeTicks: number): WalkParams {
  const maxStep = Math.min(MAX_STEP_TICKS, Math.floor(ticksWithin(capBps) / CAP_SHARE));
  const bound = Math.min(MAX_DRIFT_TICKS, rangeTicks - DEPTH_BAND_TICKS - EDGE_MARGIN_TICKS);
  if (maxStep < 1) throw new Error(`Move cap of ${capBps} bps leaves no room for a step`);
  if (bound < maxStep) throw new Error(`Liquidity range of ${rangeTicks} ticks leaves no room to move`);
  return {bound, maxStep, stepSd: maxStep / 2, reversion: REVERSION};
}

/** A standard normal draw from two uniform draws in [0, 1). */
export function gaussian(random: () => number): number {
  const u = 1 - random();
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * The next target, from the current offset. The step is at most `maxStep`; from inside the
 * bound the target stays inside it, and from outside (after someone else's trade) it heads
 * back towards it.
 */
export function nextOffset(offset: number, p: WalkParams, random: () => number): number {
  const wanted = offset * (1 - p.reversion) + gaussian(random) * p.stepSd;
  const inBound = clamp(wanted, -p.bound, p.bound);
  return Math.round(clamp(inBound, offset - p.maxStep, offset + p.maxStep));
}
