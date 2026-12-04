import {type Address, encodeAbiParameters, encodeEventTopics, type Log} from "viem";
import {describe, expect, it} from "vitest";
import {perpMarketAbi} from "../../src/abi/index.js";
import {closeExpiredOpen, closeExpiredPositions} from "../../src/actions/expire.js";
import type {KeeperContext} from "../../src/context.js";
import {newMarket} from "../../src/markets.js";
import type {WriteRequest} from "../../src/tx.js";

const marketAddress: Address = "0x00000000000000000000000000000000000000c1";
const long: Address = "0x00000000000000000000000000000000000000d1";
const short: Address = "0x00000000000000000000000000000000000000d2";
const OPENS_AT = 1_000_000n;

describe("closeExpiredOpen", () => {
  it("stays shut before the wind-down has started", () => {
    expect(closeExpiredOpen(0n, 2_000_000n)).toBe(false);
  });

  it("opens at the time the market reports, not before", () => {
    expect(closeExpiredOpen(OPENS_AT, OPENS_AT - 1n)).toBe(false);
    expect(closeExpiredOpen(OPENS_AT, OPENS_AT)).toBe(true);
    expect(closeExpiredOpen(OPENS_AT, OPENS_AT + 1n)).toBe(true);
  });
});

/** A PositionChanged log closing `account`'s `size`, as closeExpired emits it. */
function closedLog(account: Address, size: bigint): Log {
  return {
    address: marketAddress,
    topics: encodeEventTopics({abi: perpMarketAbi, eventName: "PositionChanged", args: {account}}),
    data: encodeAbiParameters(
      [
        {type: "int256"},
        {type: "int256"},
        {type: "uint256"},
        {type: "uint256"},
        {type: "int256"},
        {type: "uint256"},
        {type: "uint256"},
      ],
      [-size, 0n, 0n, 10n ** 18n, -5n, 0n, 0n],
    ),
  } as unknown as Log;
}

function setup(opensAt: bigint) {
  const market = newMarket(marketAddress, 1n);
  market.sizes.set(long, 10n);
  market.sizes.set(short, -4n);
  const sent: WriteRequest[] = [];
  const details: Record<string, unknown>[] = [];
  let reads = 0;
  const ctx = {
    publicClient: {
      readContract: (args: {functionName: string}) => {
        reads++;
        expect(args.functionName).toBe("closeExpiredOpensAt");
        return Promise.resolve(opensAt);
      },
    },
    sender: {
      send: (req: WriteRequest) => {
        sent.push(req);
        const account = req.args[0] as Address;
        const receipt = {logs: [closedLog(account, market.sizes.get(account) ?? 0n)]};
        details.push(req.details?.(receipt as never) ?? {});
        return Promise.resolve({status: "confirmed"});
      },
    },
    read: <T>(fn: () => Promise<T>) => fn(),
  } as unknown as KeeperContext;
  return {ctx, market, sent, details, reads: () => reads};
}

describe("closeExpiredPositions", () => {
  it("sends nothing on a market that is not winding down", async () => {
    const {ctx, market, sent} = setup(0n);
    expect(await closeExpiredPositions(ctx, market, OPENS_AT * 10n)).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing before closeExpired opens", async () => {
    const {ctx, market, sent} = setup(OPENS_AT);
    expect(await closeExpiredPositions(ctx, market, OPENS_AT - 1n)).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(market.sizes.size).toBe(2);
  });

  it("closes every open position once it opens, and forgets them", async () => {
    const {ctx, market, sent, details} = setup(OPENS_AT);
    const closed = await closeExpiredPositions(ctx, market, OPENS_AT);
    expect(closed).toEqual([long, short]);
    expect(sent.map((r) => [r.functionName, r.args[0], r.action])).toEqual([
      ["closeExpired", long, "expired_closed"],
      ["closeExpired", short, "expired_closed"],
    ]);
    expect(details).toEqual([
      {sizeClosed: 10n, fillPrice: 10n ** 18n, realizedPnl: -5n},
      {sizeClosed: -4n, fillPrice: 10n ** 18n, realizedPnl: -5n},
    ]);
    expect(market.sizes.size).toBe(0);
  });

  it("reads the open time until the wind-down starts, then keeps it", async () => {
    const {ctx, market, reads} = setup(OPENS_AT);
    await closeExpiredPositions(ctx, market, OPENS_AT - 10n);
    await closeExpiredPositions(ctx, market, OPENS_AT - 5n);
    expect(reads()).toBe(1);
    expect(market.closeExpiredOpensAt).toBe(OPENS_AT);

    const idle = setup(0n);
    await closeExpiredPositions(idle.ctx, idle.market, 1n);
    await closeExpiredPositions(idle.ctx, idle.market, 2n);
    expect(idle.reads()).toBe(2);
  });
});
