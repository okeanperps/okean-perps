import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ApiError, decodeCursor, encodeCursor } from "../src/api/format.js";
import { candles } from "../src/api/queries.js";
import { ConfigError, loadConfig, parseDeployments } from "../src/config.js";
import { DatabaseMismatchError, openDatabase, rollbackTo, getCursor, setCursor } from "../src/db/db.js";
import { buildBatch, serializeArgs, type DecodedLog } from "../src/sync/decode.js";

const FACTORY = "0x00000000000000000000000000000000000000f1";
const MARKET = "0x00000000000000000000000000000000000000a1";
const ADAPTER = "0x00000000000000000000000000000000000000b1";
const ACCOUNT = "0x00000000000000000000000000000000000000c1";
const LIQUIDATOR = "0x00000000000000000000000000000000000000d1";
const TX = `0x${"11".repeat(32)}` as const;
const HASH = `0x${"22".repeat(32)}` as const;
const TOKEN = 10n ** 18n;

const deployments = {
  chainId: 99801,
  deployBlock: 10,
  contracts: { MarketFactory: FACTORY, MarketDeployer: MARKET, TestUSDC: ADAPTER },
};

function log(logIndex: number, address: string, eventName: string, args: Record<string, unknown>): DecodedLog {
  return { address, blockNumber: 5n, blockHash: HASH, transactionHash: TX, logIndex, eventName, args };
}

describe("config", () => {
  it("accepts the shared deployments schema", () => {
    const d = parseDeployments(deployments);
    expect(d.contracts.MarketFactory.toLowerCase()).toBe(FACTORY);
  });

  it("rejects a file without a deploy block or factory", () => {
    expect(() => parseDeployments({ ...deployments, deployBlock: undefined })).toThrow(ConfigError);
    expect(() => parseDeployments({ ...deployments, contracts: { TestUSDC: ADAPTER } })).toThrow(/MarketFactory/);
    expect(() => parseDeployments({ ...deployments, contracts: { ...deployments.contracts, MarketFactory: "0x12" } })).toThrow(
      /address/,
    );
  });

  it("needs an RPC URL and a readable deployments file", () => {
    const dir = mkdtempSync(join(tmpdir(), "indexer-unit-"));
    const path = join(dir, "99801.json");
    writeFileSync(path, JSON.stringify(deployments));
    expect(() => loadConfig({ DEPLOYMENTS_PATH: path })).toThrow(/ELYSIUM_TESTNET_RPC_URL/);
    expect(() => loadConfig({ ELYSIUM_TESTNET_RPC_URL: "http://127.0.0.1:1", DEPLOYMENTS_PATH: join(dir, "none.json") })).toThrow(
      ConfigError,
    );
    const config = loadConfig({ ELYSIUM_TESTNET_RPC_URL: "http://127.0.0.1:1", DEPLOYMENTS_PATH: path, PORT: "9000" });
    expect(config).toMatchObject({ chainId: 99801, deployBlock: 10n, port: 9000, reorgDepth: 128 });
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("decoding", () => {
  it("lists a liquidation's fill once, as the liquidation", () => {
    const adapters = new Map([[ADAPTER, MARKET]]);
    const batch = buildBatch(
      { number: 5n, hash: HASH, parentHash: HASH, time: 1_000 },
      [
        log(3, MARKET, "Liquidated", {
          account: ACCOUNT,
          liquidator: LIQUIDATOR,
          sizeClosed: 4n * TOKEN,
          sizeLeft: 6n * TOKEN,
          price: 2n * TOKEN,
          realizedPnl: -3_000_000n,
          fee: 80_000n,
          bounty: 40_000n,
          insuranceBounty: 0n,
        }),
        log(1, ADAPTER, "PriceUpdated", { rawPrice: 2n * TOKEN, acceptedPrice: 2n * TOKEN, priceTime: 990n, clamped: false }),
        log(2, MARKET, "PositionChanged", {
          account: ACCOUNT,
          sizeDelta: -4n * TOKEN,
          newSize: 6n * TOKEN,
          entryPrice: 3n * TOKEN,
          fillPrice: 2n * TOKEN,
          realizedPnl: -3_000_000n,
          tradingFee: 0n,
          skewFee: 0n,
        }),
      ],
      FACTORY,
      adapters,
    );
    expect(batch.trades).toEqual([expect.objectContaining({ kind: "liquidation", notional: "8000000" })]);
    expect(batch.events.map((e) => [e.name, e.account_type])).toEqual([
      ["PositionChanged", null],
      ["Liquidated", "liquidation"],
    ]);
    expect(batch.prices).toEqual([expect.objectContaining({ market: MARKET, price_time: 990, clamped: 0 })]);
    expect(batch.touchedAccounts.get(MARKET)).toEqual(new Set([ACCOUNT]));
  });

  it("maps a market launched in the block to its adapter at once", () => {
    const adapters = new Map<string, string>();
    const batch = buildBatch(
      { number: 5n, hash: HASH, parentHash: HASH, time: 1_000 },
      [
        log(0, ADAPTER, "PriceUpdated", { rawPrice: TOKEN, acceptedPrice: TOKEN, priceTime: 1_000n, clamped: false }),
        log(1, FACTORY, "MarketCreated", {
          market: MARKET,
          pool: ACCOUNT,
          creator: LIQUIDATOR,
          adapter: ADAPTER,
          token: ACCOUNT,
          tier: 1,
          maxOpenInterest: 5n,
          stake: 7n,
        }),
      ],
      FACTORY,
      adapters,
    );
    expect(batch.markets).toEqual([expect.objectContaining({ address: MARKET, adapter: ADAPTER, tier: 1 })]);
    expect(batch.prices).toEqual([expect.objectContaining({ market: MARKET, price: TOKEN.toString(), log_index: 0 })]);
    expect(adapters.get(ADAPTER)).toBe(MARKET);
  });

  it("writes integers as strings and addresses in lowercase", () => {
    expect(serializeArgs({ a: 12n, b: "0xABCdef", c: true, d: 3 })).toEqual({ a: "12", b: "0xabcdef", c: true, d: 3 });
  });
});

describe("api helpers", () => {
  it("round-trips cursors and rejects garbage", () => {
    expect(decodeCursor(encodeCursor({ block: 42, log_index: 7 }))).toEqual({ block: 42, log_index: 7 });
    expect(() => decodeCursor("not-a-cursor")).toThrow(ApiError);
    expect(decodeCursor(undefined)).toBeUndefined();
  });

  it("buckets candles on UTC boundaries and carries the close over empty buckets", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    const insert = db.prepare(
      "INSERT INTO price_updates (block, log_index, market, price_time, raw_price, price, clamped) VALUES (?, ?, ?, ?, ?, ?, 0)",
    );
    insert.run(1, 0, MARKET, 3_590, "100", "100");
    insert.run(2, 0, MARKET, 3_605, "110", "110");
    insert.run(3, 0, MARKET, 3_650, "90", "90");
    insert.run(4, 0, MARKET, 3_790, "95", "95");
    const out = candles(db, MARKET, 60, 3_600, 3_800);
    expect(out).toEqual([
      { time: 3_600, open: "110", high: "110", low: "90", close: "90", volume: "0", trades: 0 },
      { time: 3_660, open: "90", high: "90", low: "90", close: "90", volume: "0", trades: 0 },
      { time: 3_720, open: "90", high: "90", low: "90", close: "90", volume: "0", trades: 0 },
      { time: 3_780, open: "95", high: "95", low: "95", close: "95", volume: "0", trades: 0 },
    ]);
    db.close();
  });
});

describe("database", () => {
  it("refuses a database built for another deployment", () => {
    const dir = mkdtempSync(join(tmpdir(), "indexer-unit-"));
    const path = join(dir, "db.sqlite");
    openDatabase(path, { chainId: 99801, deployBlock: 1n, factory: FACTORY }).close();
    expect(() => openDatabase(path, { chainId: 99801, deployBlock: 1n, factory: MARKET })).toThrow(DatabaseMismatchError);
    rmSync(dir, { recursive: true, force: true });
  });

  it("removes every row above the ancestor on a rollback", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    const insert = db.prepare(
      "INSERT INTO price_updates (block, log_index, market, price_time, raw_price, price, clamped) VALUES (?, 0, ?, 0, '1', '1', 0)",
    );
    for (const block of [1, 2, 3]) insert.run(block, MARKET);
    setCursor(db, 3n);
    rollbackTo(db, 1n);
    expect(db.prepare("SELECT block FROM price_updates").all()).toEqual([{ block: 1 }]);
    expect(getCursor(db)).toBe(1n);
    db.close();
  });
});
