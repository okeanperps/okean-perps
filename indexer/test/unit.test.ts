import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, decodeCursor, encodeCursor } from "../src/api/format.js";
import { candles, getMarket, liquidations, lpPositions, vaultFlows } from "../src/api/queries.js";
import { chainById, createClient, isRobinhood, Pacer } from "../src/chain.js";
import { ConfigError, deploymentsPath, loadConfig, parseDeployments } from "../src/config.js";
import { DatabaseMismatchError, openDatabase, rollbackTo, getCursor, setCursor } from "../src/db/db.js";
import { buildBatch, serializeArgs, type DecodedLog } from "../src/sync/decode.js";
import { writeBlock } from "../src/sync/write.js";

const FACTORY = "0x00000000000000000000000000000000000000f1";
const MARKET = "0x00000000000000000000000000000000000000a1";
const ADAPTER = "0x00000000000000000000000000000000000000b1";
const ACCOUNT = "0x00000000000000000000000000000000000000c1";
const LIQUIDATOR = "0x00000000000000000000000000000000000000d1";
const LAUNCHER = "0x00000000000000000000000000000000000000e1";
const TX = `0x${"11".repeat(32)}` as const;
const HASH = `0x${"22".repeat(32)}` as const;
const TOKEN = 10n ** 18n;

const deployments = {
  chainId: 99801,
  deployBlock: 10,
  contracts: { MarketFactory: FACTORY, MarketDeployer: MARKET, TestUSDC: ADAPTER, TestTokenLauncher: LAUNCHER },
};

function log(
  logIndex: number,
  address: string,
  eventName: string,
  args: Record<string, unknown>,
  tx: `0x${string}` = TX,
): DecodedLog {
  return { address, blockNumber: 5n, blockHash: HASH, transactionHash: tx, logIndex, eventName, args };
}

const marketCreated = (logIndex: number) =>
  log(logIndex, FACTORY, "MarketCreated", {
    market: MARKET,
    pool: ACCOUNT,
    creator: LIQUIDATOR,
    adapter: ADAPTER,
    token: ACCOUNT,
    tier: 0,
    maxOpenInterest: 5n,
    stake: 7n,
  });

const positionChanged = (logIndex: number, sizeDelta: bigint, newSize: bigint, fees = 0n, tx: `0x${string}` = TX) =>
  log(
    logIndex,
    MARKET,
    "PositionChanged",
    {
      account: ACCOUNT,
      sizeDelta,
      newSize,
      entryPrice: 3n * TOKEN,
      fillPrice: 2n * TOKEN,
      realizedPnl: -3_000_000n,
      tradingFee: fees,
      skewFee: 0n,
    },
    tx,
  );

/** Writes one block of `logs` (with its header at `number`) through the indexer's own path. */
function writeLogs(db: ReturnType<typeof openDatabase>, number: number, logs: DecodedLog[]): void {
  const batch = buildBatch(
    { number: BigInt(number), hash: HASH, parentHash: HASH, time: number * 100 },
    logs.map((l) => ({ ...l, blockNumber: BigInt(number) })),
    FACTORY,
    new Map([[ADAPTER, MARKET]]),
  );
  writeBlock(db, batch, [], []);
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

  it("parses the mainnet example from deployments/README.md, which has no test contracts", () => {
    const mainnet = JSON.parse(`{
      "chainId": 99901,
      "deployBlock": 0,
      "contracts": {
        "MarketFactory": "0x5b286e3f50A3DC9393068aCC2C5Ae80eb7276FCA",
        "MarketDeployer": "0x8B16134F2F3A1251520323AFF1BA8d401c8b8d35"
      },
      "external": {
        "UniswapV3Factory": "0x9aB05F96b143b0b9cEe75E2df9cCFf9288D4b450"
      }
    }`) as unknown;
    const d = parseDeployments(mainnet);
    expect(d).toEqual({
      chainId: 99901,
      deployBlock: 0,
      contracts: {
        MarketFactory: "0x5b286e3f50A3DC9393068aCC2C5Ae80eb7276FCA",
        MarketDeployer: "0x8B16134F2F3A1251520323AFF1BA8d401c8b8d35",
      },
      external: { UniswapV3Factory: "0x9aB05F96b143b0b9cEe75E2df9cCFf9288D4b450" },
    });
  });

  it("takes a Robinhood Chain file without the test contracts, as on Elysium mainnet", () => {
    const robinhood = {
      chainId: 4663,
      deployBlock: 1_234,
      contracts: { MarketFactory: FACTORY, MarketDeployer: MARKET },
      external: { UniswapV3Factory: ADAPTER },
    };
    const d = parseDeployments(robinhood);
    expect(d).toMatchObject({ chainId: 4663, deployBlock: 1_234 });
    expect(d.contracts.TestUSDC).toBeUndefined();
    expect(d.contracts.TestTokenLauncher).toBeUndefined();
    expect(parseDeployments({ ...robinhood, contracts: deployments.contracts }).contracts.TestUSDC?.toLowerCase()).toBe(
      ADAPTER,
    );
  });

  it("requires TestUSDG and TestTokenLauncher in the Robinhood Chain testnet file", () => {
    const rhTestnet = {
      chainId: 46630,
      deployBlock: 162_229_704,
      contracts: { MarketFactory: FACTORY, MarketDeployer: MARKET, TestUSDG: ADAPTER, TestTokenLauncher: LAUNCHER },
      external: { UniswapV3Factory: ADAPTER },
    };
    expect(parseDeployments(rhTestnet)).toMatchObject({ chainId: 46630, deployBlock: 162_229_704 });
    const without = (name: string) =>
      Object.fromEntries(Object.entries(rhTestnet.contracts).filter(([key]) => key !== name));
    const noUsdg = without("TestUSDG");
    const noLauncher = without("TestTokenLauncher");
    expect(() => parseDeployments({ ...rhTestnet, contracts: noUsdg })).toThrow(/contracts\.TestUSDG: required on chain 46630/);
    expect(() => parseDeployments({ ...rhTestnet, contracts: noLauncher })).toThrow(
      /contracts\.TestTokenLauncher: required on chain 46630/,
    );
    // Elysium testnet's dollar is not Robinhood Chain testnet's.
    expect(() => parseDeployments({ ...rhTestnet, contracts: deployments.contracts })).toThrow(/TestUSDG/);
  });

  it("reads the committed Robinhood Chain testnet deployments file", () => {
    const config = loadConfig({ CHAIN_ID: "46630", RPC_URL: "http://127.0.0.1:1", DEPLOYMENTS_DIR: join(import.meta.dirname, "..", "..", "deployments") });
    expect(config.chainId).toBe(46630);
    expect(config.deployBlock).toBeGreaterThan(0n);
    expect(config.databasePath).toBe("./data/46630.sqlite");
  });

  it("refuses a testnet file missing a test contract", () => {
    const without = (name: "TestUSDC" | "TestTokenLauncher") =>
      Object.fromEntries(Object.entries(deployments.contracts).filter(([key]) => key !== name));
    expect(() => parseDeployments({ ...deployments, contracts: without("TestUSDC") })).toThrow(
      /contracts\.TestUSDC: required on chain 99801/,
    );
    expect(() => parseDeployments({ ...deployments, contracts: without("TestTokenLauncher") })).toThrow(
      /contracts\.TestTokenLauncher: required on chain 99801/,
    );
  });
});

describe("chain selection", () => {
  const RPC = "http://127.0.0.1:1";
  let dir: string;

  /** One deployments directory with a file per chain; the Robinhood Chain one has no test contracts. */
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "indexer-unit-"));
    writeFileSync(join(dir, "99801.json"), JSON.stringify(deployments));
    writeFileSync(join(dir, "99901.json"), JSON.stringify({ ...deployments, chainId: 99901, deployBlock: 20 }));
    writeFileSync(
      join(dir, "4663.json"),
      JSON.stringify({
        chainId: 4663,
        deployBlock: 30,
        contracts: { MarketFactory: FACTORY, MarketDeployer: MARKET },
        external: { UniswapV3Factory: ADAPTER },
      }),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("takes the chain id from CHAIN_ID, Elysium testnet by default, and only a supported id", () => {
    expect(loadConfig({ RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toMatchObject({ chainId: 99801, deployBlock: 10n });
    expect(loadConfig({ CHAIN_ID: "99801", RPC_URL: RPC, DEPLOYMENTS_DIR: dir }).chainId).toBe(99801);
    expect(loadConfig({ CHAIN_ID: "99901", RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toMatchObject({
      chainId: 99901,
      deployBlock: 20n,
    });
    expect(loadConfig({ CHAIN_ID: "4663", RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toMatchObject({
      chainId: 4663,
      deployBlock: 30n,
    });
    for (const id of ["1", "998", "46631", "abc", "99801.5"]) {
      expect(() => loadConfig({ CHAIN_ID: id, RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toThrow(/CHAIN_ID/);
    }
  });

  it("paces RPC calls only when RPC_PACE_CALLS is set", () => {
    expect(loadConfig({ RPC_URL: RPC, DEPLOYMENTS_DIR: dir }).rpcPace).toBeUndefined();
    expect(loadConfig({ RPC_URL: RPC, DEPLOYMENTS_DIR: dir, RPC_PACE_CALLS: "3", RPC_PACE_MS: "750" }).rpcPace).toEqual({
      calls: 3,
      everyMs: 750,
    });
    expect(() => loadConfig({ RPC_URL: RPC, DEPLOYMENTS_DIR: dir, RPC_PACE_CALLS: "-1" })).toThrow(/RPC_PACE_CALLS/);
  });

  it("lets calls through at most `calls` per interval", async () => {
    const pacer = new Pacer({ calls: 3, everyMs: 100 });
    const start = Date.now();
    const at: number[] = [];
    await Promise.all(Array.from({ length: 7 }, () => pacer.take().then(() => at.push(Date.now() - start))));
    // Groups of 3, 3 and 1, each at least 100 ms after the one before.
    expect(at.length).toBe(7);
    const [, , third = Infinity, fourth = 0, , sixth = Infinity, seventh = 0] = at;
    expect(third).toBeLessThan(90);
    expect(fourth).toBeGreaterThanOrEqual(95);
    expect(sixth).toBeLessThan(190);
    expect(seventh).toBeGreaterThanOrEqual(195);
  });

  it("takes the RPC from RPC_URL, which is required", () => {
    expect(() => loadConfig({ DEPLOYMENTS_DIR: dir })).toThrow(/RPC_URL/);
    expect(() => loadConfig({ RPC_URL: "not a url", DEPLOYMENTS_DIR: dir })).toThrow(/RPC_URL/);
    const url = "https://rpc.example.org/key-free";
    expect(loadConfig({ CHAIN_ID: "99901", RPC_URL: url, DEPLOYMENTS_DIR: dir }).rpcUrl).toBe(url);
  });

  it("reads deployments/<chainId>.json, which must be for that chain", () => {
    expect(deploymentsPath("deployments", 99901)).toBe(join("deployments", "99901.json"));
    const config = loadConfig({ RPC_URL: RPC, DEPLOYMENTS_DIR: dir, PORT: "9000" });
    expect(config).toMatchObject({ port: 9000, reorgDepth: 128, databasePath: "./data/99801.sqlite" });
    expect(loadConfig({ CHAIN_ID: "99901", RPC_URL: RPC, DEPLOYMENTS_DIR: dir }).databasePath).toBe(
      "./data/99901.sqlite",
    );

    expect(deploymentsPath("deployments", 4663)).toBe(join("deployments", "4663.json"));
    const robinhood = loadConfig({ CHAIN_ID: "4663", RPC_URL: RPC, DEPLOYMENTS_DIR: dir });
    expect(robinhood).toMatchObject({ databasePath: "./data/4663.sqlite", factory: getAddress(FACTORY) });

    rmSync(join(dir, "99901.json"));
    expect(() => loadConfig({ CHAIN_ID: "99901", RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toThrow(/99901\.json/);
    // The message names the file and the reason, never the folder it was looked for in.
    const missing = (() => {
      try {
        loadConfig({ CHAIN_ID: "99901", RPC_URL: RPC, DEPLOYMENTS_DIR: dir });
      } catch (error) {
        return (error as Error).message;
      }
      return "";
    })();
    expect(missing).toBe("cannot read the deployments file 99901.json in DEPLOYMENTS_DIR (ENOENT)");
    expect(missing).not.toContain(dir);
    writeFileSync(join(dir, "99901.json"), JSON.stringify(deployments));
    expect(() => loadConfig({ CHAIN_ID: "99901", RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toThrow(
      /is for chain 99801, expected 99901/,
    );
    writeFileSync(join(dir, "4663.json"), JSON.stringify({ ...deployments, chainId: 99901 }));
    expect(() => loadConfig({ CHAIN_ID: "4663", RPC_URL: RPC, DEPLOYMENTS_DIR: dir })).toThrow(
      /4663\.json is for chain 99901, expected 4663/,
    );
  });

  it("defines the chain for whichever id is set", () => {
    const testnet = chainById(99801);
    expect(testnet).toMatchObject({ id: 99801, name: "Elysium Testnet", testnet: true });
    expect(testnet.rpcUrls.default.http).toEqual(["https://testnet-rpc.elysium.kinetiq.xyz"]);
    const mainnet = chainById(99901);
    expect(mainnet).toMatchObject({ id: 99901, name: "Elysium Mainnet", testnet: false });
    expect(mainnet.rpcUrls.default.http).toEqual(["https://rpc.elysium.kinetiq.xyz"]);
    expect(mainnet.nativeCurrency.symbol).toBe("HYPE");
    expect(createClient(mainnet, "http://127.0.0.1:1").chain?.id).toBe(99901);

    const rhTestnet = chainById(46630);
    expect(rhTestnet).toMatchObject({ id: 46630, name: "Robinhood Chain Testnet", testnet: true });
    expect(rhTestnet.nativeCurrency.symbol).toBe("ETH");
    expect(rhTestnet.rpcUrls.default.http).toEqual(["https://rpc.testnet.chain.robinhood.com"]);
    expect(isRobinhood(46630)).toBe(true);
    expect(isRobinhood(4663)).toBe(true);
    expect(isRobinhood(99801)).toBe(false);

    const robinhood = chainById(4663);
    expect(robinhood).toMatchObject({ id: 4663, name: "Robinhood Chain", testnet: false });
    expect(robinhood.nativeCurrency).toEqual({ name: "Ether", symbol: "ETH", decimals: 18 });
    expect(robinhood.rpcUrls.default.http).toEqual(["https://rpc.mainnet.chain.robinhood.com"]);
    expect(createClient(robinhood, "http://127.0.0.1:1").chain?.id).toBe(4663);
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

  it("lists an expiry close once, as the expiry, with the caller who closed it", () => {
    const batch = buildBatch(
      { number: 5n, hash: HASH, parentHash: HASH, time: 1_000 },
      [
        positionChanged(1, -4n * TOKEN, 0n),
        log(2, MARKET, "PositionExpired", { account: ACCOUNT, caller: LIQUIDATOR }),
        positionChanged(3, TOKEN, TOKEN, 9n, `0x${"33".repeat(32)}`),
      ],
      FACTORY,
      new Map(),
    );
    expect(batch.trades.map((t) => [t.log_index, t.kind])).toEqual([
      [1, "expiry"],
      [3, "trade"],
    ]);
    expect(batch.events.map((e) => [e.name, e.account_type])).toEqual([
      ["PositionChanged", "expiry"],
      ["PositionExpired", null],
      ["PositionChanged", "trade"],
    ]);
    expect(JSON.parse(batch.events[0]?.data ?? "{}")).toMatchObject({ sizeDelta: (-4n * TOKEN).toString(), caller: LIQUIDATOR });
    expect(batch.touchedAccounts.get(MARKET)).toEqual(new Set([ACCOUNT]));
  });

  it("reads a wind-down's start and when closeExpired opens, and a write-off as a vault flow", () => {
    const batch = buildBatch(
      { number: 5n, hash: HASH, parentHash: HASH, time: 1_000 },
      [
        log(0, MARKET, "WindDownStarted", { startedAt: 1_000n, closeExpiredOpensAt: 605_800n }),
        log(1, MARKET, "SharesWrittenOff", { shares: 7_000_000n }),
      ],
      FACTORY,
      new Map(),
    );
    expect(batch.windDowns).toEqual([{ market: MARKET, startedAt: 1_000, closeExpiredOpensAt: 605_800 }]);
    expect(batch.events.map((e) => [e.name, e.vault_type, e.account_type])).toEqual([
      ["WindDownStarted", null, null],
      ["SharesWrittenOff", "sharesWrittenOff", null],
    ]);
    expect(batch.touchedMarkets).toEqual(new Set([MARKET]));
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

describe("wind-down, write-off and liquidation bounty", () => {
  it("stores a market's wind-down, serves it, and undoes it on a rollback", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    writeLogs(db, 5, [marketCreated(0)]);
    expect(getMarket(db, MARKET, 600).windDown).toBeNull();

    writeLogs(db, 6, [log(0, MARKET, "WindDownStarted", { startedAt: 600n, closeExpiredOpensAt: 605_400n })]);
    expect(getMarket(db, MARKET, 605_399).windDown).toEqual({
      startedAt: 600,
      closeExpiredOpensAt: 605_400,
      closeExpiredOpen: false,
    });
    expect(getMarket(db, MARKET, 605_400).windDown?.closeExpiredOpen).toBe(true);

    rollbackTo(db, 5n);
    expect(getMarket(db, MARKET, 605_400).windDown).toBeNull();
    db.close();
  });

  it("zeroes every share balance and pending withdrawal in the market on a write-off", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    const other = LIQUIDATOR;
    writeLogs(db, 5, [
      marketCreated(0),
      log(1, MARKET, "LiquidityDeposited", { provider: ACCOUNT, amount: 5_000_000n, shares: 5_000_000n }),
      log(2, MARKET, "LiquidityDeposited", { provider: other, amount: 2_000_000n, shares: 2_000_000n }),
      log(3, MARKET, "WithdrawalRequested", { provider: ACCOUNT, shares: 1_000_000n, availableAt: 900n }),
    ]);
    expect(lpPositions(db, ACCOUNT)[0]).toMatchObject({ shares: "5000000", pendingWithdrawal: { shares: "1000000" } });

    // The next deposit, by someone else, writes off the worthless shares first.
    writeLogs(db, 6, [
      log(0, MARKET, "SharesWrittenOff", { shares: 7_000_000n }),
      log(1, MARKET, "LiquidityDeposited", { provider: other, amount: 3_000_000n, shares: 3_000_000n }),
    ]);
    expect(lpPositions(db, ACCOUNT)).toEqual([
      expect.objectContaining({ market: MARKET, shares: "0", deposited: "5000000", pendingWithdrawal: null }),
    ]);
    expect(lpPositions(db, other)[0]).toMatchObject({ shares: "3000000", deposited: "5000000" });
    expect(vaultFlows(db, MARKET, "sharesWrittenOff", undefined, 10).flows).toEqual([
      expect.objectContaining({ type: "sharesWrittenOff", data: { shares: "7000000" } }),
    ]);

    // A new deposit after the write-off counts from zero.
    writeLogs(db, 7, [log(0, MARKET, "LiquidityDeposited", { provider: ACCOUNT, amount: 1_000_000n, shares: 1_000_000n })]);
    expect(lpPositions(db, ACCOUNT)[0]).toMatchObject({ shares: "1000000", deposited: "6000000" });
    db.close();
  });

  it("serves the insurance bounty the event reports, below the old flat 5 USDC", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    writeLogs(db, 5, [
      marketCreated(0),
      positionChanged(1, -TOKEN / 2n, 0n),
      log(2, MARKET, "Liquidated", {
        account: ACCOUNT,
        liquidator: LIQUIDATOR,
        sizeClosed: -TOKEN / 2n,
        sizeLeft: 0n,
        price: 2n * TOKEN,
        realizedPnl: -3_000_000n,
        fee: 0n,
        bounty: 10_000n,
        insuranceBounty: 10_000n,
      }),
    ]);
    expect(liquidations(db, MARKET, undefined, 10).liquidations).toEqual([
      expect.objectContaining({ fee: "0", bounty: "10000", insuranceBounty: "10000", partial: false }),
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

  it("writes a transaction whole or not at all, nested ones included", () => {
    const db = openDatabase(":memory:", { chainId: 99801, deployBlock: 1n, factory: FACTORY });
    const put = (key: string) => db.prepare("INSERT INTO meta (key, value) VALUES (?, '1')").run(key);
    const keys = () => db.prepare<[], { key: string }>("SELECT key FROM meta WHERE key LIKE 'k%' ORDER BY key").all().map((r) => r.key);
    db.transaction(() => {
      put("k1");
      expect(() =>
        db.transaction(() => {
          put("k2");
          throw new Error("inner");
        })(),
      ).toThrow("inner");
      db.transaction(() => put("k3"))();
    })();
    expect(keys()).toEqual(["k1", "k3"]);
    expect(() =>
      db.transaction(() => {
        put("k4");
        throw new Error("outer");
      })(),
    ).toThrow("outer");
    expect(keys()).toEqual(["k1", "k3"]);
    db.close();
    db.close();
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
