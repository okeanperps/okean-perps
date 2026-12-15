import type { PublicClient } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { getMeta, openDatabase, rollbackTo, setMeta, type Db } from "../src/db/db.js";
import { createLogger } from "../src/log.js";
import { buildBatch, type DecodedLog } from "../src/sync/decode.js";
import { Indexer } from "../src/sync/indexer.js";
import { writeBlock } from "../src/sync/write.js";

const FACTORY = "0x00000000000000000000000000000000000000f1";
const LAUNCHER = "0x00000000000000000000000000000000000000e7";
const ETCHER = "0x00000000000000000000000000000000000000d1";
const ALICE = "0x0000000000000000000000000000000000000a11";
const BOB = "0x0000000000000000000000000000000000000b0b";
const TOKEN = "0x00000000000000000000000000000000000000e1";
const TOKEN_2 = "0x00000000000000000000000000000000000000e2";
const POOL = "0x00000000000000000000000000000000000000c1";
const POOL_2 = "0x00000000000000000000000000000000000000c2";
const MARKET = "0x00000000000000000000000000000000000000a1";
const CREATOR = "0x00000000000000000000000000000000000000cc";
const ADAPTER = "0x00000000000000000000000000000000000000b1";
const HASH = `0x${"22".repeat(32)}` as const;
const ONE = 10n ** 18n;

/* eslint-disable @typescript-eslint/no-explicit-any -- API answers are checked field by field */
type Json = any;

const tx = (block: number) => `0x${block.toString(16).padStart(64, "0")}` as const;

function log(logIndex: number, eventName: string, args: Record<string, unknown>, address = LAUNCHER): DecodedLog {
  return { address, blockNumber: 0n, blockHash: HASH, transactionHash: HASH, logIndex, eventName, args };
}

const terms = (mintCap: bigint, mintEnd: bigint) => ({
  amountPerMint: 10n * ONE,
  mintPrice: 10_000_000n,
  mintCap,
  mintStart: 0n,
  mintEnd,
  premineBps: 500,
  maxMintsPerWallet: 0n,
});

const etched = (logIndex: number, runeId: bigint, name: string, token: string, pool: string, mintCap: bigint, mintEnd: bigint) =>
  log(logIndex, "Etched", {
    runeId,
    etcher: ETCHER,
    token,
    pool,
    name,
    symbol: name.slice(0, 3),
    terms: terms(mintCap, mintEnd),
    sqrtPriceX96: 7n,
    tickLower: -60,
    tickUpper: 60,
  });

const minted = (logIndex: number, runeId: bigint, minter: string, count: bigint, totalMinted: bigint) =>
  log(logIndex, "Minted", {
    runeId,
    minter,
    count,
    tokens: count * 10n * ONE,
    paid: count * 10_000_000n,
    totalMinted,
  });

/** Writes block `number` (time number x 100) through the indexer's own path: decode, then write. */
function write(db: Db, number: number, logs: DecodedLog[]): void {
  const batch = buildBatch(
    { number: BigInt(number), hash: HASH, parentHash: HASH, time: number * 100 },
    logs.map((l) => ({ ...l, blockNumber: BigInt(number), transactionHash: tx(number) })),
    FACTORY,
    new Map(),
    LAUNCHER,
  );
  writeBlock(db, batch, [], []);
}

let db: Db;
let inStep = true;
let get: (path: string) => Promise<{ status: number; body: Json }>;

function api(runes: boolean) {
  const app = createApi({
    db,
    chainId: 46630,
    deployBlock: 1n,
    status: () => ({ state: "live", headBlock: 1n }),
    log: createLogger("silent"),
    ...(runes && { runes: { launcher: LAUNCHER, inStep: () => inStep } }),
  });
  return async (path: string) => {
    const response = await app.request(path);
    return { status: response.status, body: await response.json() };
  };
}

beforeEach(() => {
  db = openDatabase(":memory:", { chainId: 46630, deployBlock: 1n, factory: FACTORY });
  setMeta(db, "caught_up", "1");
  inStep = true;
  get = api(true);
});

afterEach(() => db.close());

/**
 * Rune 1 (OKEAN•PERPS, 3 mints) is etched at block 1, minted by alice and bob at 2 and 3 (the
 * third mint takes it out), sealed at 4 and its market opens at 5, which forwards creator fees
 * twice. Rune 2 (SLOW, 100 mints, window ends at time 600) is etched at 6, minted once at 7, and
 * fails once the index passes time 600. Rune 3 (FRESH) is etched at 9 and still minting.
 */
function seed(through = 10): void {
  const blocks: [number, DecodedLog[]][] = [
    [1, [etched(0, 1n, "OKEAN•PERPS", TOKEN, POOL, 3n, 10_000n)]],
    [2, [minted(0, 1n, ALICE, 2n, 2n)]],
    [3, [minted(0, 1n, BOB, 1n, 3n)]],
    [
      4,
      [
        log(0, "Sealed", {
          runeId: 1n,
          pool: POOL,
          liquidity: 99n,
          usdcToPool: 8_000_000n,
          tokensToPool: 25n * ONE,
          stake: 2_000_000n,
          premine: ONE,
          totalSupply: 56n * ONE,
          opensAt: 90_000n,
        }),
      ],
    ],
    [
      5,
      [
        log(0, "MarketOpened", { runeId: 1n, market: MARKET, creator: CREATOR, pool: POOL, adapter: ADAPTER, stake: 2_000_000n }),
        log(1, "CreatorFeesForwarded", { runeId: 1n, etcher: ETCHER, market: MARKET, amount: 5n }),
        log(2, "CreatorFeesForwarded", { runeId: 1n, etcher: ETCHER, market: MARKET, amount: 7n }),
      ],
    ],
    [6, [etched(0, 2n, "SLOW", TOKEN_2, POOL_2, 100n, 600n)]],
    [7, [minted(0, 2n, ALICE, 1n, 1n)]],
    [8, [log(0, "Refunded", { runeId: 2n, account: ALICE, tokensBurned: 10n * ONE, paid: 10_000_000n })]],
    [9, [etched(0, 3n, "FRESH", TOKEN, POOL, 5n, 100_000n)]],
    [10, []],
  ];
  for (const [number, logs] of blocks) if (number <= through) write(db, number, logs);
}

describe("GET /v1/runes", () => {
  it("lists every rune for the mint board, newest first, with mints, minters and status", async () => {
    seed();
    const { status, body } = await get("/v1/runes");
    expect(status).toBe(200);
    expect(body.launcher).toBe(LAUNCHER);
    expect(body.runes.map((r: Json) => [r.id, r.name, r.status])).toEqual([
      [3, "FRESH", "minting"],
      [2, "SLOW", "failed"],
      [1, "OKEAN•PERPS", "open"],
    ]);
    expect(body.next).toBeNull();
    const okean = body.runes[2];
    expect(okean).toEqual({
      id: 1,
      name: "OKEAN•PERPS",
      symbol: "OKE",
      token: TOKEN,
      pool: POOL,
      etcher: ETCHER,
      terms: {
        amountPerMint: (10n * ONE).toString(),
        mintPrice: "10000000",
        mintCap: "3",
        mintStart: 0,
        mintEnd: 10_000,
        premineBps: 500,
        maxMintsPerWallet: "0",
      },
      mints: "3",
      minters: 2,
      status: "open",
      opensAt: 90_000,
      market: MARKET,
      etched: { block: 1, time: 100, txHash: tx(1), logIndex: 0 },
    });
    expect(body.runes[1]).toMatchObject({ mints: "1", minters: 1, opensAt: null, market: null });
    expect(body.runes[0]).toMatchObject({ mints: "0", minters: 0 });
  });

  it("follows each rune through its stages", async () => {
    const statuses = async () => ((await get("/v1/runes")).body.runes as Json[]).map((r) => r.status).reverse();
    seed(2);
    expect(await statuses()).toEqual(["minting"]);
    write(db, 3, [minted(0, 1n, BOB, 1n, 3n)]);
    expect(await statuses()).toEqual(["mintedOut"]);
    seed(4);
    const sealed = (await get("/v1/runes")).body.runes[0];
    expect(sealed).toMatchObject({ status: "sealed", opensAt: 90_000, market: null });
    seed(5);
    expect(await statuses()).toEqual(["open"]);
  });

  it("pages with limit, before and next", async () => {
    seed();
    const first = await get("/v1/runes?limit=2");
    expect(first.body.runes.map((r: Json) => r.id)).toEqual([3, 2]);
    expect(typeof first.body.next).toBe("string");
    const second = await get(`/v1/runes?limit=2&before=${first.body.next}`);
    expect(second.body.runes.map((r: Json) => r.id)).toEqual([1]);
    expect(second.body.next).toBeNull();
    expect((await get("/v1/runes?limit=101")).status).toBe(400);
    expect((await get("/v1/runes?limit=0")).status).toBe(400);
    expect((await get("/v1/runes?before=nope")).body.error).toEqual({ code: "bad_request", message: "cursor is not valid" });
  });

  it("answers with no runes when there are none, or no launcher", async () => {
    write(db, 1, []);
    expect((await get("/v1/runes")).body).toMatchObject({ launcher: LAUNCHER, runes: [], next: null });
    get = api(false);
    expect((await get("/v1/runes")).body).toMatchObject({ launcher: null, runes: [], next: null });
    expect((await get("/v1/runes/1")).status).toBe(404);
  });

  it("waits while the launcher's events are behind the rest", async () => {
    seed();
    inStep = false;
    const { status, body } = await get("/v1/runes");
    expect(status).toBe(503);
    expect(body.error.code).toBe("not_ready");
    expect((await get("/v1/runes/1")).status).toBe(503);
  });
});

describe("GET /v1/runes/:id", () => {
  it("shows a rune with its seal, market, creator fees, refunds and latest mints", async () => {
    seed();
    const { status, body } = await get("/v1/runes/1");
    expect(status).toBe(200);
    const rune = body.rune;
    expect(rune).toMatchObject({ id: 1, name: "OKEAN•PERPS", status: "open", mints: "3", minters: 2 });
    expect(rune.recentMints).toEqual([
      { block: 3, time: 300, txHash: tx(3), logIndex: 0, minter: BOB, count: "1", tokens: (10n * ONE).toString(), paid: "10000000", totalMinted: "3" },
      { block: 2, time: 200, txHash: tx(2), logIndex: 0, minter: ALICE, count: "2", tokens: (20n * ONE).toString(), paid: "20000000", totalMinted: "2" },
    ]);
    expect(rune.sealedInfo).toEqual({
      block: 4,
      time: 400,
      txHash: tx(4),
      logIndex: 0,
      liquidity: "99",
      usdcToPool: "8000000",
      tokensToPool: (25n * ONE).toString(),
      stake: "2000000",
      premine: ONE.toString(),
      totalSupply: (56n * ONE).toString(),
      opensAt: 90_000,
    });
    expect(rune.marketInfo).toMatchObject({ market: MARKET, creator: CREATOR, adapter: ADAPTER, stake: "2000000", block: 5 });
    expect(rune.creatorFeesForwarded).toBe("12");
    expect(rune.refunds).toEqual({ count: 0, paid: "0" });

    const failed = (await get("/v1/runes/2")).body.rune;
    expect(failed).toMatchObject({ status: "failed", sealedInfo: null, marketInfo: null });
    expect(failed.refunds).toEqual({ count: 1, paid: "10000000" });
  });

  it("is 404 in the usual form for an unknown rune, and 400 for a bad id", async () => {
    seed();
    const unknown = await get("/v1/runes/42");
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: { code: "not_found", message: "no rune with this id" } });
    expect((await get("/v1/runes/abc")).status).toBe(400);
    expect((await get("/v1/runes/0")).status).toBe(400);
  });
});

describe("rune events in /v1/activity", () => {
  it("shows etches, mint-outs and perp markets opening among the rest, newest first", async () => {
    seed();
    const { body } = await get("/v1/activity");
    expect(body.activity.map((a: Json) => [a.kind, a.block])).toEqual([
      ["etch", 9],
      ["etch", 6],
      ["perpOpen", 5],
      ["mintOut", 3],
      ["etch", 1],
    ]);
    const [, , open, out, etch] = body.activity;
    expect(etch).toEqual({
      kind: "etch",
      market: null,
      block: 1,
      time: 100,
      txHash: tx(1),
      logIndex: 0,
      runeId: 1,
      name: "OKEAN•PERPS",
      symbol: "OKE",
      etcher: ETCHER,
      token: TOKEN,
      pool: POOL,
    });
    expect(out).toMatchObject({ kind: "mintOut", runeId: 1, minter: BOB, mints: "3", market: null });
    expect(open).toMatchObject({ kind: "perpOpen", runeId: 1, market: MARKET, pool: POOL, name: "OKEAN•PERPS" });

    const page = await get("/v1/activity?limit=2");
    const rest = await get(`/v1/activity?limit=10&before=${page.body.next}`);
    expect([...page.body.activity, ...rest.body.activity]).toEqual(body.activity);
  });
});

describe("rune rows on a reorg", () => {
  it("go with the blocks they came from, and the launcher's cursor goes back too", async () => {
    seed();
    setMeta(db, "rune_cursor", "10");
    rollbackTo(db, 3n);
    expect(getMeta(db, "rune_cursor")).toBe("3");
    const { body } = await get("/v1/runes");
    expect(body.runes.map((r: Json) => [r.id, r.status, r.mints])).toEqual([[1, "mintedOut", "3"]]);
  });
});

/** A chain of blocks 1 to `head` whose only logs are the launcher's, served as the RPC would. */
function fakeChain(head: bigint, logs: DecodedLog[]) {
  const block = (n: bigint) => ({
    number: n,
    hash: `0x${n.toString(16).padStart(64, "0")}`,
    parentHash: `0x${(n - 1n).toString(16).padStart(64, "0")}`,
    timestamp: n * 100n,
  });
  return {
    getBlockNumber: () => Promise.resolve(head),
    getBlock: ({ blockNumber }: { blockNumber: bigint }) => Promise.resolve(block(blockNumber)),
    getLogs: ({ address, fromBlock, toBlock }: { address: string | string[]; fromBlock: bigint; toBlock: bigint }) => {
      const wanted = (Array.isArray(address) ? address : [address]).map((a) => a.toLowerCase());
      return Promise.resolve(
        logs
          .filter((l) => wanted.includes(l.address) && l.blockNumber >= fromBlock && l.blockNumber <= toBlock)
          .map((l) => ({ ...l, blockHash: block(l.blockNumber).hash })),
      );
    },
  } as unknown as PublicClient;
}

describe("indexing the launcher", () => {
  const options = {
    factory: FACTORY,
    deployBlock: 1n,
    logRangeMax: 4,
    reorgDepth: 8,
    snapshotIntervalS: 60,
    pollIntervalMs: 1000,
  } as const;
  const at = (block: bigint, l: DecodedLog) => ({ ...l, blockNumber: block, transactionHash: tx(Number(block)) });

  it("reads a launcher added after the rest was indexed from the deploy block, then keeps it in step", async () => {
    const logs = [
      at(3n, etched(0, 1n, "OKEAN•PERPS", TOKEN, POOL, 3n, 10_000n)),
      at(7n, minted(0, 1n, ALICE, 3n, 3n)),
    ];
    // First indexed without the launcher, up to block 10.
    await new Indexer(db, fakeChain(10n, logs), options, createLogger("silent")).tick();
    expect(getMeta(db, "cursor")).toBe("10");
    expect(db.prepare("SELECT COUNT(*) AS n FROM runes").get()).toEqual({ n: 0 });

    // The deployments file now lists the launcher: its events are read from the deploy block.
    const withRunes = { ...options, runeLauncher: LAUNCHER as `0x${string}` };
    const later = [...logs, at(12n, minted(0, 1n, BOB, 0n, 3n)), at(14n, etched(0, 2n, "SECOND", TOKEN_2, POOL_2, 9n, 10_000n))];
    const indexer = new Indexer(db, fakeChain(15n, later), withRunes, createLogger("silent"));
    expect(indexer.runesInStep()).toBe(false);
    await indexer.tick();
    expect(getMeta(db, "cursor")).toBe("15");
    expect(getMeta(db, "rune_cursor")).toBe("15");
    expect(indexer.runesInStep()).toBe(true);
    const ids = db.prepare<[], { id: number }>("SELECT id FROM runes ORDER BY id").all();
    expect(ids.map((r) => r.id)).toEqual([1, 2]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rune_events").get()).toEqual({ n: 4 });

    // A tick with nothing new reads nothing twice.
    await indexer.tick();
    expect(db.prepare("SELECT COUNT(*) AS n FROM rune_events").get()).toEqual({ n: 4 });
  });
});
