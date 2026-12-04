import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import {
  expectedFill,
  leverageOf,
  limitPrice,
  marginFor,
  positionAfter,
  readTradeMarket,
  tradingFeeFor,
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
