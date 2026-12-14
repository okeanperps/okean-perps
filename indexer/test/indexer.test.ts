import { rmSync } from "node:fs";
import { join } from "node:path";
import { maxUint256, type Account, type Address, type PublicClient } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { createClient } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { getCursor, openDatabase, type Db } from "../src/db/db.js";
import { createLogger } from "../src/log.js";
import { Indexer } from "../src/sync/indexer.js";
import { TestChain, testnet } from "./chain.js";
import {
  adapterArtifact,
  deploySystem,
  factoryArtifact,
  marketArtifact,
  ONE_USDC_TICK,
  poolArtifact,
  usdcArtifact,
  type System,
} from "./deploy.js";

const USDC = 1_000_000n;
const TOKEN = 10n ** 18n;
const GUARDED = 0;
const DAY = 86_400;

/* eslint-disable @typescript-eslint/no-explicit-any -- API answers are checked field by field */
type Json = any;

interface Harness {
  db: Db;
  indexer: Indexer;
  get: (path: string) => Promise<Json>;
  status: (path: string) => Promise<number>;
  sync: () => Promise<void>;
}

const log = createLogger("silent");
const opened: Db[] = [];

function harness(sys: System, client: PublicClient, dbPath: string, logRangeMax = 50): Harness {
  const db = openDatabase(dbPath, { chainId: 99801, deployBlock: sys.deployBlock, factory: sys.factory });
  opened.push(db);
  const indexer = new Indexer(
    db,
    client,
    {
      factory: sys.factory,
      deployBlock: sys.deployBlock,
      logRangeMax,
      reorgDepth: 64,
      snapshotIntervalS: 3600,
      pollIntervalMs: 100,
    },
    log,
  );
  const api = createApi({ db, chainId: 99801, deployBlock: sys.deployBlock, status: () => indexer.status(), log });
  return {
    db,
    indexer,
    get: async (path) => (await api.request(path)).json(),
    status: async (path) => (await api.request(path)).status,
    sync: async () => {
      await indexer.tick();
      const cursor = getCursor(db);
      if (cursor !== undefined) await indexer.refreshSnapshots(cursor);
    },
  };
}

/** A client whose `method` fails whenever `fail` says so. */
function faulty(client: PublicClient, method: "getLogs" | "getBlock", fail: (args: any) => boolean): PublicClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== method) return Reflect.get(target, prop, receiver);
      return async (args: any) => {
        if (fail(args)) throw new Error(`${method} refused`);
        return (target[method] as (a: unknown) => Promise<unknown>)(args);
      };
    },
  });
}

function dump(db: Db, table: string): unknown[] {
  return db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3`).all();
}

describe("indexer against a local chain", () => {
  let chain: TestChain;
  let sys: System;
  let h: Harness;
  let creator: Account, creator2: Account, lp: Account, alice: Account, bob: Account, carol: Account, keeper: Account;
  let market: Address, market2: Address, adapter: Address;

  const usdcAbi = usdcArtifact.abi;
  const factoryAbi = factoryArtifact.abi;
  const marketAbi = marketArtifact.abi;

  async function fund(account: Account, spender: Address): Promise<void> {
    await chain.send(account, sys.usdc, usdcAbi, "claim");
    await chain.send(account, sys.usdc, usdcAbi, "approve", [spender, maxUint256]);
  }

  beforeAll(async () => {
    chain = await TestChain.start();
    sys = await deploySystem(chain);
    const accounts = [];
    for (let i = 0; i < 7; i++) accounts.push(await chain.account());
    [creator, creator2, lp, alice, bob, carol, keeper] = accounts as [Account, Account, Account, Account, Account, Account, Account];
    await fund(creator, sys.factory);
    await fund(creator2, sys.factory);

    for (const pool of sys.pools) await chain.send(keeper, sys.factory, factoryAbi, "registerPool", [pool, 0]);
    await chain.wait(DAY + 1);
    await chain.send(creator, sys.factory, factoryAbi, "createMarket", [sys.pools[0], GUARDED, 2000n * USDC]);
    await chain.send(creator2, sys.factory, factoryAbi, "createMarket", [sys.pools[1], GUARDED, 2000n * USDC]);
    market = await chain.read<Address>(sys.factory, factoryAbi, "marketOf", [sys.pools[0]]);
    market2 = await chain.read<Address>(sys.factory, factoryAbi, "marketOf", [sys.pools[1]]);
    adapter = await chain.read<Address>(market, marketAbi, "adapter");
    for (const account of [lp, alice, bob, carol]) await fund(account, market);

    h = harness(sys, createClient(testnet, chain.url), join(sys.dir, "main.sqlite"));
  });

  afterAll(() => {
    for (const db of opened) db.close();
    chain?.stop();
    if (sys !== undefined) rmSync(sys.dir, { recursive: true, force: true });
  });

  it("reads its settings from the deployments file", () => {
    const config = loadConfig({ RPC_URL: chain.url, DEPLOYMENTS_DIR: sys.dir });
    expect(config.factory.toLowerCase()).toBe(sys.factory.toLowerCase());
    expect(config.deployBlock).toBe(sys.deployBlock);
  });

  it("answers not ready until it has reached the head", async () => {
    expect(await h.status("/v1/markets")).toBe(503);
    expect((await h.get("/v1/health")).status).toBe("syncing");
  });

  it("lists registered pools and launched markets", async () => {
    await h.sync();
    const health = await h.get("/v1/health");
    expect(health).toMatchObject({ chainId: 99801, status: "live", lagBlocks: 0 });

    const { pools } = await h.get("/v1/pools");
    expect(pools).toHaveLength(2);
    const { markets } = await h.get("/v1/markets");
    expect(markets).toHaveLength(2);
    const m = markets.find((x: Json) => x.address === market.toLowerCase());
    expect(m).toMatchObject({
      pool: sys.pools[0]?.toLowerCase(),
      adapter: adapter.toLowerCase(),
      tier: "guarded",
      creator: creator.address.toLowerCase(),
      active: true,
      replacedBy: null,
    });
    expect(m.maxOpenInterest).toBe((await chain.read<bigint>(market, marketAbi, "maxOpenInterest")).toString());
    expect(m.stats).toMatchObject({ vaultSize: (2000n * USDC).toString(), priceStatus: "live", trades24h: 0 });
    expect(BigInt(m.stats.price)).toBe(await chain.read<bigint>(adapter, adapterArtifact.abi, "lastPrice"));
    expect(m.stats.fundingRatePerHour).toBe("0");
  });

  it("follows liquidity deposits", async () => {
    await chain.send(lp, market, marketAbi, "depositLiquidity", [5000n * USDC]);
    await h.sync();
    const { lp: positions } = await h.get(`/v1/accounts/${lp.address}/vault`);
    expect(positions).toEqual([
      expect.objectContaining({
        market: market.toLowerCase(),
        shares: (await chain.read<bigint>(market, marketAbi, "sharesOf", [lp.address])).toString(),
        deposited: (5000n * USDC).toString(),
        withdrawn: "0",
        pendingWithdrawal: null,
      }),
    ]);
    const { flows } = await h.get(`/v1/markets/${market}/vault/flows`);
    expect(flows.map((f: Json) => f.type)).toEqual(["lpDeposit", "stakeDeposit"]);
  });

  it("records trades, positions and market stats", async () => {
    await chain.send(bob, market, marketAbi, "depositMargin", [1500n * USDC]);
    await chain.send(bob, market, marketAbi, "trade", [-1000n * TOKEN, 0n]);
    await chain.send(alice, market, marketAbi, "depositMargin", [320n * USDC]);
    await chain.send(alice, market, marketAbi, "trade", [900n * TOKEN, 2n * TOKEN]);
    await chain.send(carol, market, marketAbi, "depositMargin", [100n * USDC]);
    await chain.send(carol, market, marketAbi, "trade", [50n * TOKEN, 2n * TOKEN]);
    await chain.send(carol, market, marketAbi, "close", [0n]);
    await h.sync();

    const { trades } = await h.get(`/v1/markets/${market}/trades`);
    expect(trades).toHaveLength(4);
    expect(trades.map((t: Json) => t.sizeDelta)).toEqual([
      (-50n * TOKEN).toString(),
      (50n * TOKEN).toString(),
      (900n * TOKEN).toString(),
      (-1000n * TOKEN).toString(),
    ]);
    for (const t of trades) {
      expect(t.kind).toBe("trade");
      const size = BigInt(t.sizeDelta) < 0n ? -BigInt(t.sizeDelta) : BigInt(t.sizeDelta);
      expect(t.notional).toBe(((size * BigInt(t.fillPrice)) / 10n ** 30n).toString());
      expect(BigInt(t.tradingFee)).toBeGreaterThan(0n);
    }

    const { market: m } = await h.get(`/v1/markets/${market}`);
    expect(m.stats.longSize).toBe((900n * TOKEN).toString());
    expect(m.stats.shortSize).toBe((1000n * TOKEN).toString());
    expect(m.stats.skew).toBe((-100n * TOKEN).toString());
    expect(m.stats.trades24h).toBe(4);
    const volume = trades.reduce((sum: bigint, t: Json) => sum + BigInt(t.notional), 0n);
    expect(m.stats.volume24h).toBe(volume.toString());

    const { positions } = await h.get(`/v1/accounts/${alice.address}/positions`);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      market: market.toLowerCase(),
      size: (900n * TOKEN).toString(),
      margin: (await chain.read<bigint>(market, marketAbi, "margin", [alice.address])).toString(),
    });
    expect((await h.get(`/v1/accounts/${carol.address}/positions`)).positions).toEqual([]);

    const { events } = await h.get(`/v1/accounts/${carol.address}/history`);
    expect(events.map((e: Json) => e.type)).toEqual(["trade", "trade", "marginDeposit"]);
    const page1 = await h.get(`/v1/markets/${market}/trades?limit=3`);
    const page2 = await h.get(`/v1/markets/${market}/trades?limit=3&cursor=${page1.nextCursor}`);
    expect(page1.trades).toHaveLength(3);
    expect(page2.trades).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
  });

  it("records funding settled on a touch", async () => {
    await chain.wait(3600);
    await chain.send(keeper, market, marketAbi, "settleFunding", [bob.address]);
    await h.sync();
    const { events } = await h.get(`/v1/accounts/${bob.address}/history?type=funding`);
    expect(events).toHaveLength(1);
    expect(BigInt(events[0].data.owed)).toBeGreaterThan(0n);
    const { points } = await h.get(`/v1/markets/${market}/funding`);
    expect(points.length).toBeGreaterThan(0);
    const last = points.at(-1);
    expect(last.longFundingIndex).toBe((await chain.read<bigint>(market, marketAbi, "longFundingIndex")).toString());
    const rate = await chain.read<bigint>(market, marketAbi, "fundingRate");
    expect(rate).toBeLessThan(0n);
    expect(last.fundingRatePerHour).toBe(rate.toString());
  });

  it("records a liquidation once, after a price crash", async () => {
    await chain.send(keeper, sys.pools[0] as Address, poolArtifact.abi, "setTick", [ONE_USDC_TICK - 3000]);
    for (let i = 0; i < 80; i++) {
      await chain.wait(60);
      await chain.send(keeper, adapter, adapterArtifact.abi, "update");
      if (i > 25 && (await chain.read<boolean>(market, marketAbi, "isLiquidatable", [alice.address]))) break;
    }
    expect(await chain.read<boolean>(market, marketAbi, "isLiquidatable", [alice.address])).toBe(true);
    await chain.send(keeper, market, marketAbi, "liquidate", [alice.address]);
    await h.sync();

    const { liquidations } = await h.get("/v1/liquidations");
    expect(liquidations).toHaveLength(1);
    const l = liquidations[0];
    expect(l).toMatchObject({ account: alice.address.toLowerCase(), liquidator: keeper.address.toLowerCase() });
    expect(l.partial).toBe(l.sizeLeft !== "0");
    const [size] = await chain.read<[bigint]>(market, marketAbi, "positions", [alice.address]);
    expect(l.sizeLeft).toBe(size.toString());

    const { trades } = await h.get(`/v1/markets/${market}/trades`);
    expect(trades).toHaveLength(5);
    expect(trades[0]).toMatchObject({ kind: "liquidation", account: alice.address.toLowerCase(), tx: l.tx });
    const { market: m } = await h.get(`/v1/markets/${market}`);
    const volume = trades.reduce((sum: bigint, t: Json) => sum + BigInt(t.notional), 0n);
    expect(m.stats.volume24h).toBe(volume.toString());

    const history = (await h.get(`/v1/accounts/${alice.address}/history`)).events.map((e: Json) => e.type);
    expect(history.filter((t: string) => t === "liquidation")).toHaveLength(1);
    expect(history.filter((t: string) => t === "trade")).toHaveLength(1);
  });

  it("builds price candles aligned to UTC", async () => {
    const { candles } = await h.get(`/v1/markets/${market}/candles?interval=1m`);
    expect(candles.length).toBeGreaterThan(25);
    for (const c of candles) {
      expect(c.time % 60).toBe(0);
      expect(BigInt(c.low)).toBeLessThanOrEqual(BigInt(c.open));
      expect(BigInt(c.high)).toBeGreaterThanOrEqual(BigInt(c.close));
    }
    expect(BigInt(candles.at(-1).close)).toBe(await chain.read<bigint>(adapter, adapterArtifact.abi, "lastPrice"));
    expect(BigInt(candles.at(-1).close)).toBeLessThan(BigInt(candles[0].open));
    const hourly = await h.get(`/v1/markets/${market}/candles?interval=1h`);
    const hourlyTrades = hourly.candles.reduce((n: number, c: Json) => n + c.trades, 0);
    expect(hourlyTrades).toBe(5);
    expect(await h.status(`/v1/markets/${market}/candles?interval=2m`)).toBe(400);
  });

  it("serves the activity feed and the fee earnings the chain shows", async () => {
    const { activity, next } = await h.get("/v1/activity");
    expect(next).toBeNull();
    // Two launches, four trades and one liquidation, whose fill is listed once, as the liquidation.
    expect(activity.map((a: Json) => a.kind)).toEqual([
      "liquidation",
      "trade",
      "trade",
      "trade",
      "trade",
      "launch",
      "launch",
    ]);
    const { liquidations } = await h.get("/v1/liquidations");
    expect(activity[0]).toMatchObject({
      market: market.toLowerCase(),
      account: alice.address.toLowerCase(),
      txHash: liquidations[0].tx,
      fee: liquidations[0].fee,
      bounty: liquidations[0].bounty,
    });
    const paged = await h.get("/v1/activity?limit=4");
    const rest = await h.get(`/v1/activity?limit=4&before=${paged.next}`);
    expect([...paged.activity, ...rest.activity]).toEqual(activity);

    const owed = await chain.read<bigint>(market, marketAbi, "creatorFeesOwed");
    expect(owed).toBeGreaterThan(0n);
    const before = (await h.get(`/v1/markets/${market}/earnings`)).earnings;
    expect(before).toMatchObject({ creator: creator.address.toLowerCase(), creatorClaimed: "0" });
    expect(before.creatorUnclaimed).toBe(owed.toString());
    expect(before.toCreator).toBe(owed.toString());
    expect(before.last24h.toCreator).toBe(owed.toString());
    expect(before.toTreasury).toBe((await chain.read<bigint>(market, marketAbi, "treasuryOwed")).toString());

    // Anyone may pay the creator what it is owed.
    await chain.send(keeper, market, marketAbi, "claimCreatorFees");
    await h.sync();
    const after = (await h.get(`/v1/markets/${market}/earnings`)).earnings;
    expect(after).toMatchObject({ toCreator: owed.toString(), creatorClaimed: owed.toString(), creatorUnclaimed: "0" });
    expect(await chain.read<bigint>(market, marketAbi, "creatorFeesOwed")).toBe(0n);

    const all = await h.get("/v1/earnings");
    expect(all.markets.map((m: Json) => m.market)).toContain(market.toLowerCase());
    expect(all.markets[0].market).toBe(market.toLowerCase());
    expect(all.totals.toCreator).toBe(
      all.markets.reduce((sum: bigint, m: Json) => sum + BigInt(m.toCreator), 0n).toString(),
    );
  });

  it("follows a liquidity withdrawal and the vault's history", async () => {
    await chain.send(lp, market, marketAbi, "requestWithdrawal", [1000n * USDC]);
    await chain.wait(DAY + 1);
    await chain.send(lp, market, marketAbi, "withdrawLiquidity");
    await h.sync();

    const [requested, availableAt] = await chain.read<[bigint, bigint]>(market, marketAbi, "withdrawalRequest", [lp.address]);
    const { lp: positions } = await h.get(`/v1/accounts/${lp.address}/vault`);
    const p = positions[0];
    expect(p.shares).toBe((await chain.read<bigint>(market, marketAbi, "sharesOf", [lp.address])).toString());
    expect(BigInt(p.withdrawn)).toBeGreaterThan(0n);
    if (requested === 0n) expect(p.pendingWithdrawal).toBeNull();
    else expect(p.pendingWithdrawal).toMatchObject({ shares: requested.toString(), availableAt: Number(availableAt) });

    const { points } = await h.get(`/v1/markets/${market}/vault/history?interval=1h`);
    expect(points.length).toBeGreaterThan(1);
    expect(points.at(-1).totalShares).toBe((await chain.read<bigint>(market, marketAbi, "totalShares")).toString());
    expect(points.at(-1).insurance).toBe((await chain.read<bigint>(market, marketAbi, "insurance")).toString());
  });

  it("keeps a replaced market listed and readable", async () => {
    await chain.send(creator2, market2, marketAbi, "requestStakeWithdrawal", [1n * USDC]);
    await chain.wait(DAY + 1);
    await chain.send(creator2, market2, marketAbi, "withdrawCreatorStake");
    await chain.send(creator2, sys.factory, factoryAbi, "createMarket", [sys.pools[1], GUARDED, 2000n * USDC]);
    const replacement = await chain.read<Address>(sys.factory, factoryAbi, "marketOf", [sys.pools[1]]);
    await h.sync();

    const replaced = (await h.get("/v1/markets?active=false")).markets;
    expect(replaced).toEqual([
      expect.objectContaining({ address: market2.toLowerCase(), active: false, replacedBy: replacement.toLowerCase() }),
    ]);
    expect((await h.get("/v1/markets?active=true")).markets).toHaveLength(2);
    const { pool } = await h.get(`/v1/pools/${sys.pools[1]}`);
    expect(pool.market).toBe(replacement.toLowerCase());
    expect(pool.markets).toEqual([market2.toLowerCase(), replacement.toLowerCase()]);
    expect((await h.get(`/v1/markets/${market2}`)).market.stats.creatorStake).toBe((1999n * USDC).toString());
    const types = (await h.get(`/v1/markets/${market2}/vault/flows`)).flows.map((f: Json) => f.type);
    expect(types).toEqual(["stakeWithdraw", "stakeWithdrawRequest", "stakeDeposit"]);
  });

  it("drops the blocks of a reorg and indexes the new ones once", async () => {
    const snapshot = await chain.test.snapshot();
    await chain.send(bob, market, marketAbi, "depositMargin", [10n * USDC]);
    await h.sync();
    const deposits = async () =>
      (await h.get(`/v1/accounts/${bob.address}/history?type=marginDeposit`)).events.map((e: Json) => e.data.amount);
    expect(await deposits()).toEqual([(10n * USDC).toString(), (1500n * USDC).toString()]);

    await chain.test.revert({ id: snapshot });
    await chain.send(bob, market, marketAbi, "depositMargin", [20n * USDC]);
    await chain.test.mine({ blocks: 3 });
    await h.sync();
    expect(await deposits()).toEqual([(20n * USDC).toString(), (1500n * USDC).toString()]);

    const { positions } = await h.get(`/v1/accounts/${bob.address}/positions`);
    expect(positions[0].margin).toBe((await chain.read<bigint>(market, marketAbi, "margin", [bob.address])).toString());
    const head = await chain.client.getBlockNumber();
    expect((await h.get("/v1/health")).indexedBlock).toBe(Number(head));
  });

  it("follows a wind-down and lists an expiry close once", async () => {
    await chain.send(creator, market, marketAbi, "startWindDown");
    await h.sync();
    const startedAt = Number(await chain.read<bigint>(market, marketAbi, "windDownStartedAt"));
    const opensAt = Number(await chain.read<bigint>(market, marketAbi, "closeExpiredOpensAt"));
    expect(opensAt).toBe(startedAt + 7 * DAY);
    expect((await h.get(`/v1/markets/${market}`)).market.windDown).toEqual({
      startedAt,
      closeExpiredOpensAt: opensAt,
      closeExpiredOpen: false,
    });
    expect((await h.get(`/v1/markets/${market2}`)).market.windDown).toBeNull();

    const [size] = await chain.read<[bigint]>(market, marketAbi, "positions", [bob.address]);
    expect(size).toBeLessThan(0n);
    await chain.wait(7 * DAY);
    await chain.send(keeper, market, marketAbi, "closeExpired", [bob.address]);
    await h.sync();

    expect((await h.get(`/v1/markets/${market}`)).market.windDown.closeExpiredOpen).toBe(true);
    const { trades } = await h.get(`/v1/markets/${market}/trades?account=${bob.address}`);
    expect(trades[0]).toMatchObject({ kind: "expiry", sizeDelta: (-size).toString(), newSize: "0", tradingFee: "0", skewFee: "0" });
    expect(trades.filter((t: Json) => t.kind === "expiry")).toHaveLength(1);

    const { events } = await h.get(`/v1/accounts/${bob.address}/history`);
    const expiries = events.filter((e: Json) => e.type === "expiry");
    expect(expiries).toHaveLength(1);
    expect(expiries[0]).toMatchObject({ tx: trades[0].tx, data: { caller: keeper.address.toLowerCase(), newSize: "0" } });
    // The close settles funding in the same transaction; the fill itself is listed once.
    const inTx = events.filter((e: Json) => e.tx === trades[0].tx).map((e: Json) => e.type);
    expect(inTx.filter((t: string) => t !== "funding")).toEqual(["expiry"]);
    expect((await h.get(`/v1/accounts/${bob.address}/positions`)).positions).toEqual([]);
    expect((await h.get(`/v1/accounts/${bob.address}/history?type=expiry`)).events).toHaveLength(1);
  });

  it("resumes after a crash with the same rows as a clean run, shrinking log ranges as needed", async () => {
    const client = createClient(testnet, chain.url);
    const head = await chain.client.getBlockNumber();
    const middle = sys.deployBlock + (head - sys.deployBlock) / 2n;
    const crashing = harness(
      sys,
      faulty(client, "getBlock", (args) => BigInt(args.blockNumber) >= middle),
      join(sys.dir, "restart.sqlite"),
      20,
    );
    await expect(crashing.indexer.tick()).rejects.toThrow();
    const stoppedAt = getCursor(crashing.db);
    expect(stoppedAt).toBeDefined();
    expect(stoppedAt as bigint).toBeLessThan(middle);
    expect(stoppedAt as bigint).toBeGreaterThanOrEqual(sys.deployBlock);
    crashing.db.close();

    const resumed = harness(sys, client, join(sys.dir, "restart.sqlite"), 20);
    await resumed.indexer.tick();

    let refused = 0;
    const clean = harness(
      sys,
      faulty(client, "getLogs", (args) => {
        const big = BigInt(args.toBlock) - BigInt(args.fromBlock) + 1n > 7n;
        if (big) refused++;
        return big;
      }),
      join(sys.dir, "clean.sqlite"),
      50,
    );
    await clean.indexer.tick();
    expect(refused).toBeGreaterThan(0);

    expect(getCursor(resumed.db)).toBe(head);
    expect(getCursor(clean.db)).toBe(head);
    for (const table of ["pools", "markets", "events", "trades", "price_updates", "account_snapshots"]) {
      expect(dump(resumed.db, table)).toEqual(dump(clean.db, table));
    }
    // The main index went through a reorg: it must hold exactly the rows of a clean run.
    for (const table of ["pools", "markets", "events", "trades", "price_updates"]) {
      expect(dump(h.db, table)).toEqual(dump(clean.db, table));
    }
  });
});
