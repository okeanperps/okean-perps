import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import {
  expectedFill,
  leverageOf,
  limitPrice,
  marginFor,
  marginRule,
  marginToAdd,
  positionAfter,
  readTradeMarket,
  tradingFeeFor,
  type TradeMarket,
} from "@/lib/trade";
import { randomAddress, USDC, WAD } from "./fixtures";

describe("order maths, as the market does it", () => {
  it("fills at the worse of mark and reference, or the mark without a reference", () => {
    expect(expectedFill(true, WAD, (WAD * 101n) / 100n)).toBe((WAD * 101n) / 100n);
    expect(expectedFill(false, WAD, (WAD * 101n) / 100n)).toBe(WAD);
    expect(expectedFill(true, WAD, null)).toBe(WAD);
  });

  it("moves the limit against the trader, rounding a buy up", () => {
    expect(limitPrice(true, WAD, 100n)).toBe((WAD * 101n) / 100n);
    expect(limitPrice(false, WAD, 100n)).toBe((WAD * 99n) / 100n);
    expect(limitPrice(true, 3n, 100n)).toBe(4n);
  });

  it("needs notional over leverage as margin, rounded up", () => {
    expect(marginFor(300n * USDC, 30_000n)).toBe(100n * USDC);
    expect(marginFor(1n, 30_000n)).toBe(1n);
  });

  it("charges the trading fee on the whole size at the fill, rounded up", () => {
    // 100 tokens at 2 USDC, 6 bps: 0.12 USDC.
    expect(tradingFeeFor(100n * WAD, 2n * WAD, 6n)).toBe(120_000n);
    expect(tradingFeeFor(-100n * WAD, 2n * WAD, 6n)).toBe(120_000n);
    expect(tradingFeeFor(1n, 1n, 6n)).toBe(1n);
  });

  const flat = { size: 0n, entryPrice: 0n, margin: 100n * USDC, pendingFunding: 0n };
  const fill = (price: bigint, pnl = 0n, fees = 0n) => ({
    fillPrice: price,
    realizedPnl: pnl,
    profitPaid: pnl > 0n ? pnl : 0n,
    fees,
  });

  it("opens at the fill and takes fees and funding from margin", () => {
    expect(
      positionAfter({ ...flat, pendingFunding: 2n * USDC }, 10n * WAD, fill(WAD, 0n, USDC)),
    ).toEqual({ size: 10n * WAD, entryPrice: WAD, margin: 97n * USDC });
  });

  it("averages the entry on an increase, rounding against the trader", () => {
    const long = { ...flat, size: 1n * WAD, entryPrice: 1n };
    expect(positionAfter(long, 1n * WAD, fill(2n)).entryPrice).toBe(2n);
    const short = { ...flat, size: -1n * WAD, entryPrice: 1n };
    expect(positionAfter(short, -1n * WAD, fill(2n)).entryPrice).toBe(1n);
  });

  it("keeps the entry on a reduce, resets it on a flip and clears it on a close", () => {
    const long = { ...flat, size: 10n * WAD, entryPrice: WAD };
    expect(positionAfter(long, -4n * WAD, fill(2n * WAD, 4n * USDC))).toEqual({
      size: 6n * WAD,
      entryPrice: WAD,
      margin: 104n * USDC,
    });
    expect(positionAfter(long, -15n * WAD, fill(2n * WAD)).entryPrice).toBe(2n * WAD);
    expect(positionAfter(long, -10n * WAD, fill(2n * WAD)).entryPrice).toBe(0n);
  });

  it("books only the profit actually paid under a haircut", () => {
    const long = { ...flat, size: 10n * WAD, entryPrice: WAD };
    const haircut = {
      fillPrice: 2n * WAD,
      realizedPnl: 10n * USDC,
      profitPaid: 6n * USDC,
      fees: 0n,
    };
    expect(positionAfter(long, -10n * WAD, haircut).margin).toBe(106n * USDC);
  });

  it("states leverage as notional over margin", () => {
    expect(leverageOf(300n * WAD, WAD, 100n * USDC)).toBe(30_000n);
    expect(leverageOf(300n * WAD, WAD, 0n)).toBeNull();
  });
});

/** A factory with one market; every read has a fixed answer. */
function fakeChain() {
  const factory = randomAddress();
  const market = randomAddress();
  const adapter = randomAddress();
  const pool = randomAddress();
  const params = {
    maxLeverage: 3n,
    maintenanceMarginBps: 1667n,
    skewCapRatioBps: 5000n,
    maxFundingBpsPerHour: 10n,
    maxSkewFeeBps: 50n,
    minCreatorStake: 2000n * USDC,
    liquidationTargetBps: 2500n,
    minPoolAge: 86_400n,
    minMoveCost: 10_000n * USDC,
    openInterestShareBps: 2500n,
    moveCapBps: 100n,
  };
  const answers: Record<string, unknown> = {
    source: `0x${"11".repeat(32)}`,
    lastPrice: 2n * WAD,
    lastUpdatedAt: 1_000n,
    status: 1,
    entryReference: [false, 0n],
    moveCapBps: 100n,
    longSize: 10n * WAD,
    shortSize: 0n,
    openInterestCap: 5_000n * USDC,
    skewCap: 1_000n * USDC,
    fundingRate: 10n ** 14n,
    haircutRatio: WAD,
    TRADING_FEE_BPS: 6n,
    MIN_POSITION_NOTIONAL: 10n * USDC,
    closeExpiredOpensAt: 0n,
  };
  const readContract = async ({
    address,
    functionName,
    args = [],
  }: {
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown> => {
    if (address === factory) {
      if (functionName === "marketCount") return 1n;
      if (functionName === "marketAt") return market;
      if (functionName === "marketOf") return market;
      if (functionName === "tierParams") return params;
      if (functionName === "info") {
        return {
          pool,
          token: randomAddress(),
          adapter,
          tier: 0,
          creator: randomAddress(),
          maxOpenInterest: 0n,
          createdAt: 1n,
        };
      }
    }
    if (functionName === "maxLeverageBps") return args[0] ? 25_000n : 30_000n;
    if (functionName === "symbol") return "TKN";
    if ((address === market || address === adapter) && functionName in answers) {
      return answers[functionName];
    }
    throw new Error(`unexpected call ${functionName}`);
  };
  return { factory, market, params, client: { readContract } as unknown as PublicClient };
}

/** A guarded market at 1 USDC with an empty book: 3x, 1,000 USDC skew cap, 0.5% most skew fee. */
function emptyBook(overrides: Partial<TradeMarket> = {}): TradeMarket {
  return {
    params: { maxLeverage: 3n, maxSkewFeeBps: 50n },
    price: WAD,
    reference: WAD,
    longSize: 0n,
    shortSize: 0n,
    skewCap: 1_000n * USDC,
    tradingFeeBps: 6n,
    ...overrides,
  } as TradeMarket;
}

describe("the margin a trade needs, as the market asks it", () => {
  const flat = { size: 0n, entryPrice: 0n };

  it("steps the crowded side's leverage down with the trade's own size", () => {
    // 300 long on an empty book crowds the longs: 300 of the 1,000 cap leaves 3x - 2 x 0.3 =
    // 2.4x, so 125 USDC, not the 100 the side's 3x before the trade suggests.
    const rule = marginRule(emptyBook(), flat, 300n * WAD, WAD);
    expect(rule.required).toBe(125n * USDC);
    expect(marginFor(300n * USDC, 30_000n)).toBe(100n * USDC);
    // 0.06% of 300, and 0.5% of 300 x 300 / (2 x 1,000).
    expect(rule.tradingFee).toBe(180_000n);
    expect(rule.skewFee).toBe(225_000n);
    expect(rule.entryLoss).toBe(0n);
  });

  it("gives the thin side its full leverage and charges no skew fee for narrowing", () => {
    const market = emptyBook({ longSize: 500n * WAD });
    const rule = marginRule(market, flat, -300n * WAD, WAD);
    expect(rule.required).toBe(100n * USDC);
    expect(rule.skewFee).toBe(0n);
  });

  it("counts the loss a long shows at once when the reference is under the mark", () => {
    const market = emptyBook({ reference: (WAD * 99n) / 100n });
    // A buy fills at the mark, 1.00, and is valued at the worse 0.99: 100 x 0.01 = 1 USDC.
    const rule = marginRule(market, flat, 100n * WAD, WAD);
    expect(rule.entryLoss).toBe(1n * USDC);
  });

  it("adds the fees, the entry loss and a 2% buffer, rounded up to the cent", () => {
    const rule = { required: 100n * USDC, tradingFee: 60_000n, skewFee: 25_000n, entryLoss: 0n };
    // Nothing in the market yet: 100.085, and 2% of it, 2.0017: 102.0867.
    expect(marginToAdd({ rule, check: null, chosen: 0n, margin: 0n })).toBe(102_090_000n);
    // The market asks more than the rule: its own figure wins.
    const asked = { ok: false as const, required: 110n * USDC, available: 0n };
    expect(marginToAdd({ rule, check: asked, chosen: 0n, margin: 0n })).toBe(112_290_000n);
    // With margin covering the fees, the market says exactly what counts: 110 - 60 short.
    const part = { ok: false as const, required: 110n * USDC, available: 60n * USDC };
    expect(marginToAdd({ rule, check: part, chosen: 0n, margin: 61n * USDC })).toBe(52_210_000n);
    // A lower leverage picked by the trader asks more than the market, and is kept.
    expect(marginToAdd({ rule, check: part, chosen: 150n * USDC, margin: 61n * USDC })).toBe(
      93_010_000n,
    );
    // The market takes it as it is: nothing to add.
    const fine = { ok: true as const, result: null };
    expect(marginToAdd({ rule, check: fine, chosen: 50n * USDC, margin: 200n * USDC })).toBe(0n);
  });
});

describe("readTradeMarket", () => {
  it("reads the market's views, its tier's presets and the price status", async () => {
    const { client, factory, market, params } = fakeChain();
    const m = await readTradeMarket(client, factory, market);
    expect(m).toMatchObject({
      params,
      active: true,
      price: 2n * WAD,
      priceStatus: "closeOnly",
      reference: null,
      fundingRate: 10n ** 14n,
      maxLeverageBps: { long: 25_000n, short: 30_000n },
      minPositionNotional: 10n * USDC,
      windDownOpensAt: null,
    });
  });

  it("answers null for an address the factory never launched", async () => {
    const { client, factory } = fakeChain();
    expect(await readTradeMarket(client, factory, randomAddress())).toBeNull();
  });
});
