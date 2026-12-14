import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { openDatabase, setMeta, type Db } from "../src/db/db.js";
import { createLogger } from "../src/log.js";
import { buildBatch, type DecodedLog } from "../src/sync/decode.js";
import { writeBlock } from "../src/sync/write.js";

const FACTORY = "0x00000000000000000000000000000000000000f1";
const MARKET = "0x00000000000000000000000000000000000000a1";
const MARKET_2 = "0x00000000000000000000000000000000000000a2";
const ADAPTER = "0x00000000000000000000000000000000000000b1";
const ADAPTER_2 = "0x00000000000000000000000000000000000000b2";
const POOL = "0x00000000000000000000000000000000000000c1";
const POOL_2 = "0x00000000000000000000000000000000000000c2";
const TOKEN = "0x00000000000000000000000000000000000000e1";
const CREATOR = "0x00000000000000000000000000000000000000d1";
const CREATOR_2 = "0x00000000000000000000000000000000000000d2";
const ALICE = "0x0000000000000000000000000000000000000a11";
const BOB = "0x0000000000000000000000000000000000000b0b";
const KEEPER = "0x00000000000000000000000000000000000000cc";
const HASH = `0x${"22".repeat(32)}` as const;
const ONE = 10n ** 18n;

/* eslint-disable @typescript-eslint/no-explicit-any -- API answers are checked field by field */
type Json = any;

const tx = (block: number) => `0x${block.toString(16).padStart(64, "0")}` as const;

function log(logIndex: number, address: string, eventName: string, args: Record<string, unknown>): DecodedLog {
  return { address, blockNumber: 0n, blockHash: HASH, transactionHash: HASH, logIndex, eventName, args };
}

const launch = (logIndex: number, market: string, adapter: string, pool: string, creator: string) =>
  log(logIndex, FACTORY, "MarketCreated", {
    market,
    pool,
    creator,
    adapter,
    token: TOKEN,
    tier: 1,
    maxOpenInterest: 5n,
    stake: 7n,
  });

const trade = (logIndex: number, market: string, account: string, sizeDelta: bigint, fee: bigint) =>
  log(logIndex, market, "PositionChanged", {
    account,
    sizeDelta,
    newSize: sizeDelta,
    entryPrice: 2n * ONE,
    fillPrice: 2n * ONE,
    realizedPnl: 0n,
    tradingFee: fee,
    skewFee: 0n,
  });

const fees = (logIndex: number, market: string, toVault: bigint, toInsurance: bigint, toTreasury: bigint, toCreator: bigint) =>
  log(logIndex, market, "TradingFeeDistributed", { toVault, toInsurance, toTreasury, toCreator });

/** Writes block `number` (time number x 100) through the indexer's own path: decode, then write. */
function write(db: Db, number: number, logs: DecodedLog[]): void {
  const batch = buildBatch(
    { number: BigInt(number), hash: HASH, parentHash: HASH, time: number * 100 },
    logs.map((l) => ({ ...l, blockNumber: BigInt(number), transactionHash: tx(number) })),
    FACTORY,
    new Map(),
  );
  writeBlock(db, batch, [], []);
}

let db: Db;
let get: (path: string) => Promise<{ status: number; body: Json }>;

beforeEach(() => {
  db = openDatabase(":memory:", { chainId: 46630, deployBlock: 1n, factory: FACTORY });
  setMeta(db, "caught_up", "1");
  const app = createApi({
    db,
    chainId: 46630,
    deployBlock: 1n,
    status: () => ({ state: "live", headBlock: 1n }),
    log: createLogger("silent"),
  });
  get = async (path) => {
    const response = await app.request(path);
    return { status: response.status, body: await response.json() };
  };
});

afterEach(() => db.close());

/**
 * Two markets: the first launched at block 1, traded at 2, a liquidation at 3 (its fill and the
 * Liquidated event in one transaction), fees claimed at 4; the second launched at 5, with a trade
 * and larger creator fees at 800. Block 900 moves the index on, so the last 24 hours start at
 * time 90000 - 86400 = 3600: only block 800's fees are in them.
 */
function seed(): void {
  write(db, 1, [launch(0, MARKET, ADAPTER, POOL, CREATOR)]);
  write(db, 2, [trade(3, MARKET, ALICE, 10n * ONE, 400_000n), fees(4, MARKET, 100n, 50n, 30n, 20n)]);
  write(db, 3, [
    trade(1, MARKET, BOB, -4n * ONE, 200_000n),
    log(2, MARKET, "Liquidated", {
      account: BOB,
      liquidator: KEEPER,
      sizeClosed: -4n * ONE,
      sizeLeft: 0n,
      price: 2n * ONE,
      realizedPnl: -5n,
      fee: 9_000n,
      bounty: 3_000n,
      insuranceBounty: 1_000n,
    }),
    fees(3, MARKET, 10n, 5n, 3n, 2n),
  ]);
  write(db, 4, [log(0, MARKET, "CreatorFeesClaimed", { amount: 15n })]);
  write(db, 5, [launch(0, MARKET_2, ADAPTER_2, POOL_2, CREATOR_2)]);
  write(db, 800, [trade(0, MARKET_2, ALICE, ONE, 1_000_000n), fees(1, MARKET_2, 1_000n, 500n, 300n, 200n)]);
  write(db, 900, []);
}

describe("GET /v1/activity", () => {
  it("lists launches, trades and liquidations across markets, newest first, a liquidation's fill once", async () => {
    seed();
    const { status, body } = await get("/v1/activity");
    expect(status).toBe(200);
    expect(body.activity.map((a: Json) => [a.kind, a.block])).toEqual([
      ["trade", 800],
      ["launch", 5],
      ["liquidation", 3],
      ["trade", 2],
      ["launch", 1],
    ]);
    expect(body.next).toBeNull();
    expect(body).toMatchObject({ indexedBlock: 900, indexedTime: 90_000 });

    const [, launched, liquidation, traded] = body.activity;
    expect(launched).toEqual({
      kind: "launch",
      market: MARKET_2,
      block: 5,
      time: 500,
      txHash: tx(5),
      logIndex: 0,
      token: TOKEN,
      pool: POOL_2,
      tier: "standard",
      creator: CREATOR_2,
    });
    expect(liquidation).toEqual({
      kind: "liquidation",
      market: MARKET,
      block: 3,
      time: 300,
      txHash: tx(3),
      logIndex: 2,
      account: BOB,
      liquidator: KEEPER,
      sizeClosed: (-4n * ONE).toString(),
      price: (2n * ONE).toString(),
      fee: "9000",
      bounty: "3000",
      insuranceBounty: "1000",
    });
    // Notional in margin-token units (6 decimals): 10 tokens at 2 is 20.
    expect(traded).toEqual({
      kind: "trade",
      market: MARKET,
      block: 2,
      time: 200,
      txHash: tx(2),
      logIndex: 3,
      account: ALICE,
      sizeDelta: (10n * ONE).toString(),
      price: (2n * ONE).toString(),
      notional: "20000000",
    });
  });

  it("pages with `before` and `next`, 50 by default and at most 100", async () => {
    seed();
    const first = await get("/v1/activity?limit=2");
    expect(first.body.activity.map((a: Json) => a.block)).toEqual([800, 5]);
    expect(typeof first.body.next).toBe("string");
    const second = await get(`/v1/activity?limit=2&before=${first.body.next}`);
    expect(second.body.activity.map((a: Json) => a.block)).toEqual([3, 2]);
    const third = await get(`/v1/activity?limit=2&before=${second.body.next}`);
    expect(third.body.activity.map((a: Json) => a.block)).toEqual([1]);
    expect(third.body.next).toBeNull();

    for (let block = 1000; block < 1060; block++) write(db, block, [trade(0, MARKET, ALICE, ONE, 1n)]);
    const all = await get("/v1/activity");
    expect(all.body.activity).toHaveLength(50);
    expect((await get("/v1/activity?limit=100")).body.activity).toHaveLength(65);

    expect(await get("/v1/activity?limit=101")).toEqual({
      status: 400,
      body: { error: { code: "bad_request", message: "limit must be between 1 and 100" } },
    });
    expect((await get("/v1/activity?limit=0")).status).toBe(400);
    expect((await get("/v1/activity?before=garbage")).body).toEqual({
      error: { code: "bad_request", message: "cursor is not valid" },
    });
  });

  it("answers an empty feed before anything has happened", async () => {
    const { status, body } = await get("/v1/activity");
    expect(status).toBe(200);
    expect(body).toMatchObject({ activity: [], next: null });
  });
});

describe("GET /v1/earnings and /v1/markets/:market/earnings", () => {
  it("sums each market's fee split all time and over the last 24 hours, with its claims", async () => {
    seed();
    const { status, body } = await get("/v1/earnings");
    expect(status).toBe(200);
    expect(body.markets.map((m: Json) => m.market)).toEqual([MARKET_2, MARKET]);
    expect(body.markets[1]).toEqual({
      market: MARKET,
      token: TOKEN,
      creator: CREATOR,
      toVault: "110",
      toInsurance: "55",
      toTreasury: "33",
      toCreator: "22",
      creatorClaimed: "15",
      creatorUnclaimed: "7",
      last24h: { toVault: "0", toInsurance: "0", toTreasury: "0", toCreator: "0" },
    });
    expect(body.markets[0]).toMatchObject({
      market: MARKET_2,
      creator: CREATOR_2,
      toCreator: "200",
      creatorClaimed: "0",
      creatorUnclaimed: "200",
      last24h: { toVault: "1000", toInsurance: "500", toTreasury: "300", toCreator: "200" },
    });
    expect(body.totals).toEqual({
      toVault: "1110",
      toInsurance: "555",
      toTreasury: "333",
      toCreator: "222",
      creatorClaimed: "15",
      creatorUnclaimed: "207",
      last24h: { toVault: "1000", toInsurance: "500", toTreasury: "300", toCreator: "200" },
    });
    expect(body).toMatchObject({ indexedBlock: 900, indexedTime: 90_000 });
  });

  it("serves one market's earnings, 404 for an unknown market and 400 for a malformed one", async () => {
    seed();
    const one = await get(`/v1/markets/${MARKET.toUpperCase().replace("0X", "0x")}/earnings`);
    expect(one.status).toBe(200);
    expect(one.body.earnings).toEqual((await get("/v1/earnings")).body.markets[1]);

    expect(await get("/v1/markets/0x00000000000000000000000000000000000000a9/earnings")).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: "no market at this address" } },
    });
    expect((await get("/v1/markets/0x12/earnings")).status).toBe(400);
  });

  it("lists a market with no fees at zero, and answers empty totals before any market", async () => {
    const empty = await get("/v1/earnings");
    expect(empty.body).toMatchObject({
      markets: [],
      totals: {
        toVault: "0",
        toInsurance: "0",
        toTreasury: "0",
        toCreator: "0",
        creatorClaimed: "0",
        creatorUnclaimed: "0",
        last24h: { toVault: "0", toInsurance: "0", toTreasury: "0", toCreator: "0" },
      },
    });
    write(db, 1, [launch(0, MARKET, ADAPTER, POOL, CREATOR)]);
    const { body } = await get(`/v1/markets/${MARKET}/earnings`);
    expect(body.earnings).toMatchObject({ market: MARKET, toCreator: "0", creatorUnclaimed: "0" });
  });
});
