import {describe, expect, it} from "vitest";
import {amountToMove, sqrtPriceAtTick, tokenPrice} from "../../src/demo/uniswap.js";
import {
  CAP_SHARE,
  MAX_DRIFT_TICKS,
  nextOffset,
  ticksWithin,
  type WalkParams,
  walkParams,
} from "../../src/demo/walk.js";

/** A seeded generator, so every run walks the same path. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The price change, in basis points, of a move of `ticks`. */
const moveBps = (ticks: number) => (1.0001 ** Math.abs(ticks) - 1) * 10_000;

/** The demo pools as launched: 360 ticks of liquidity each side; Guarded tier, 1% cap. */
const LAUNCH_RANGE = 360;
const GUARDED_CAP_BPS = 100;

describe("demo price walk", () => {
  it("sizes the walk to the cap and the launch's liquidity", () => {
    const p = walkParams(GUARDED_CAP_BPS, LAUNCH_RANGE);
    // A quarter of the cap: 24 ticks, about 0.24%.
    expect(p.maxStep).toBe(24);
    // Depth is read 198 ticks each side; it stays inside the 360-tick position.
    expect(p.bound).toBe(150);
    expect(moveBps(p.maxStep)).toBeLessThan(GUARDED_CAP_BPS / CAP_SHARE);
    // A wide position is still held to about ±5%.
    expect(walkParams(GUARDED_CAP_BPS, 10_000).bound).toBe(MAX_DRIFT_TICKS);
    expect(moveBps(MAX_DRIFT_TICKS)).toBeLessThan(501);
    // A larger cap allows larger steps, never above 0.3%.
    expect(walkParams(1000, LAUNCH_RANGE).maxStep).toBe(30);
  });

  it("refuses a pool with no room to move", () => {
    expect(() => walkParams(GUARDED_CAP_BPS, 220)).toThrow(/no room/);
    expect(() => walkParams(3, LAUNCH_RANGE)).toThrow(/no room/);
  });

  it("stays in bounds and under the per-update cap over a long walk", () => {
    for (const [cap, range] of [
      [GUARDED_CAP_BPS, LAUNCH_RANGE],
      [200, LAUNCH_RANGE],
      [50, 2000],
      [1000, 10_000],
    ] as const) {
      const p = walkParams(cap, range);
      const random = seeded(cap * 7 + range);
      let offset = 0;
      let furthest = 0;
      let largestStep = 0;
      let allWhole = true;
      let sum = 0;
      const steps = 200_000;
      for (let i = 0; i < steps; i++) {
        const next = nextOffset(offset, p, random);
        allWhole &&= Number.isInteger(next);
        largestStep = Math.max(largestStep, Math.abs(next - offset));
        furthest = Math.max(furthest, Math.abs(next));
        sum += next;
        offset = next;
      }
      expect(allWhole).toBe(true);
      expect(largestStep).toBeLessThanOrEqual(p.maxStep);
      expect(moveBps(largestStep)).toBeLessThan(cap / CAP_SHARE);
      expect(furthest).toBeLessThanOrEqual(p.bound);
      // It wanders, but around the start.
      expect(furthest).toBeGreaterThan(p.maxStep);
      expect(Math.abs(sum / steps)).toBeLessThan(p.maxStep / 2);
    }
  });

  it("makes mostly small moves", () => {
    const p = walkParams(GUARDED_CAP_BPS, LAUNCH_RANGE);
    const random = seeded(42);
    let offset = 0;
    let small = 0;
    const steps = 20_000;
    for (let i = 0; i < steps; i++) {
      const next = nextOffset(offset, p, random);
      if (moveBps(next - offset) < 20) small++;
      offset = next;
    }
    // Most moves are a few tenths of a percent or less.
    expect(small / steps).toBeGreaterThan(0.8);
  });

  it("heads back from outside the bound, one capped step at a time", () => {
    const p: WalkParams = walkParams(GUARDED_CAP_BPS, LAUNCH_RANGE);
    const random = seeded(7);
    for (const start of [400, -400, p.bound + 1, -(p.bound + 1)]) {
      let offset = start;
      for (let i = 0; i < 100 && Math.abs(offset) > p.bound; i++) {
        const next = nextOffset(offset, p, random);
        expect(Math.abs(next)).toBeLessThan(Math.abs(offset));
        expect(Math.abs(next - offset)).toBeLessThanOrEqual(p.maxStep);
        offset = next;
      }
      expect(Math.abs(offset)).toBeLessThanOrEqual(p.bound);
    }
  });

  it("is checked against a few known numbers", () => {
    expect(ticksWithin(100)).toBe(99);
    expect(sqrtPriceAtTick(0)).toBe(2n ** 96n);
    // The launch price, about 1.0024 test dollars per token, either way round.
    expect(tokenPrice(-276_300, true, 18, 6)).toBe("1.002405");
    expect(tokenPrice(276_300, false, 18, 6)).toBe("1.002405");
    // Rising and falling prices need input; holding needs none.
    const at = sqrtPriceAtTick(-276_300);
    const liquidity = 1_175_843_152_897_600_309n;
    expect(amountToMove(liquidity, at, at, 3000)).toBe(0n);
    const up = amountToMove(liquidity, at, sqrtPriceAtTick(-276_276), 3000);
    const down = amountToMove(liquidity, at, sqrtPriceAtTick(-276_324), 3000);
    // 24 ticks either way through this pool's liquidity: about 1,400 test dollars, or about as
    // many tokens.
    expect(up).toBeGreaterThan(1_300_000_000n);
    expect(up).toBeLessThan(1_500_000_000n);
    expect(down).toBeGreaterThan(1_300n * 10n ** 18n);
    expect(down).toBeLessThan(1_500n * 10n ** 18n);
  });
});
