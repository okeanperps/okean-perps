import {mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {http} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import type {ScanCacheFile} from "../../src/scanCache.js";
import {
  deploySystem,
  ONE_USDC_TICK,
  openLong,
  pushUntilLiquidatable,
  setPoolTick,
  startKeeper,
  type TestKeeper,
  type TestSystem,
} from "./fixture.js";
import {type LocalNode, startNode} from "./node.js";
import {randomAddress} from "../random.js";

/** Two blocks per event request: the scan from the deploy block takes many requests. */
const SMALL_RANGE = "2";
/** Past the idle age (300 s): every market's price is due. */
const PRICE_DUE_SECONDS = 360;
const REORG_OVERLAP = 20n;

/** Runs the background scan until every market has caught up. */
async function scanToEnd(keeper: TestKeeper): Promise<void> {
  for (let i = 0; i < 1000 && keeper.keeper.scanning(); i++) {
    await keeper.keeper.scanUntil(Date.now() + 60_000);
  }
  expect(keeper.keeper.scanning()).toBe(false);
}

const indexOf = (keeper: TestKeeper, event: string) => keeper.lines.findIndex((l) => l.event === event);

describe("keeper start", () => {
  let node: LocalNode;
  let sys: TestSystem;

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("pushes a due price on the first pass, before the account scan from the deploy block ends", async () => {
    await node.advance(PRICE_DUE_SECONDS);
    const keeper = await startKeeper(sys, {env: {LOG_RANGE: SMALL_RANGE}});
    expect(keeper.events("scan_cache_missing")).toHaveLength(1);

    await keeper.keeper.runOnce();
    expect(keeper.events("price_pushed")).toHaveLength(1);
    expect(keeper.events("market_scan_done")).toHaveLength(0);
    expect(keeper.keeper.markets[0]?.scanDone).toBe(false);

    await scanToEnd(keeper);
    expect(keeper.events("market_scan_done")).toHaveLength(1);
    expect(indexOf(keeper, "price_pushed")).toBeLessThan(indexOf(keeper, "market_scan_done"));
    expect(keeper.events("market_error")).toHaveLength(0);
  });

  it("resumes from the cache after a restart: a due price first, then only the blocks since", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "okean-keeper-restart-")), "scan.json");
    const env = {LOG_RANGE: SMALL_RANGE, SCAN_CACHE_FILE: file};
    const market = sys.markets[0]!;
    await openLong(sys, market, 1_000_000_000n, 1000n);
    // A longer history, so a full scan is plainly longer than a resume.
    await node.testClient.mine({blocks: 200});

    const first = await startKeeper(sys, {env});
    await first.keeper.runOnce();
    await scanToEnd(first);
    first.keeper.saveIfDue(true);
    const saved = JSON.parse(readFileSync(file, "utf8")) as ScanCacheFile;
    const entry = saved.markets[market.address.toLowerCase()];
    expect(entry).toBeDefined();
    const savedTo = BigInt(entry!.scannedTo);
    const accountsBefore = first.keeper.markets[0]!.sizes.size;
    expect(accountsBefore).toBeGreaterThan(0);

    // While the keeper is down: a new position, and the price falls due.
    const late = await openLong(sys, market, 1_000_000_000n, 500n);
    await node.advance(PRICE_DUE_SECONDS);

    let logReads = 0;
    const counting = http(node.url, {
      onFetchRequest: async (request) => {
        logReads += ((await request.clone().text()).match(/eth_getLogs/g) ?? []).length;
      },
    });
    const second = await startKeeper(sys, {env, transport: counting});
    expect(second.events("scan_cache_loaded")).toHaveLength(1);

    await second.keeper.runOnce();
    expect(second.events("price_pushed")).toHaveLength(1);
    expect(second.events("market_scan_resumed")).toEqual([
      expect.objectContaining({market: market.address, from: String(savedTo - REORG_OVERLAP + 1n)}),
    ]);
    await scanToEnd(second);

    const head = await node.publicClient.getBlockNumber();
    // Only the blocks from the saved one (less the overlap) were read again, never from the
    // deploy block.
    const resumeReads = Number((head - (savedTo - REORG_OVERLAP) + 1n) / 2n) + 2;
    const fullReads = Number((head - sys.deployBlock) / 2n);
    expect(logReads).toBeLessThanOrEqual(resumeReads);
    expect(logReads).toBeLessThan(fullReads / 2);
    // The accounts saved, plus the one opened while it was down.
    const sizes = second.keeper.markets[0]!.sizes;
    expect(sizes.size).toBe(accountsBefore + 1);
    expect(sizes.has(late)).toBe(true);
  });

  it("ignores a cache from another chain or factory, and scans from the deploy block", async () => {
    const market = sys.markets[0]!;
    for (const [chainId, factory] of [
      [1, sys.factory],
      [99801, randomAddress()],
    ] as const) {
      const file = join(mkdtempSync(join(tmpdir(), "okean-keeper-other-")), "scan.json");
      const other: ScanCacheFile = {
        version: 1,
        chainId,
        factory: factory.toLowerCase(),
        savedAt: new Date().toISOString(),
        markets: {[market.address.toLowerCase()]: {scannedTo: "999999999", sizes: {}}},
      };
      writeFileSync(file, JSON.stringify(other));
      const keeper = await startKeeper(sys, {env: {LOG_RANGE: SMALL_RANGE, SCAN_CACHE_FILE: file}});
      expect(keeper.events("scan_cache_ignored")).toHaveLength(1);
      await keeper.keeper.runOnce();
      expect(keeper.events("market_scan_resumed")).toHaveLength(0);
      expect(keeper.keeper.markets[0]!.scannedTo).toBe(sys.deployBlock - 1n);
    }
  });
});

describe("liquidations at start", () => {
  let node: LocalNode;
  let sys: TestSystem;

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("wait for the market's account scan, then go ahead", async () => {
    const market = sys.markets[0]!;
    await openLong(sys, market, 1_000_000_000n, 1000n);
    const risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    const mover = await sys.newAccount();
    await setPoolTick(sys, market, ONE_USDC_TICK - 8000, mover);
    await pushUntilLiquidatable(sys, market, risky, mover);

    const keeper = await startKeeper(sys, {env: {LOG_RANGE: SMALL_RANGE}});
    await keeper.keeper.runOnce();
    expect(keeper.events("liquidated")).toHaveLength(0);
    expect(keeper.events("market_error")).toHaveLength(0);

    await scanToEnd(keeper);
    await keeper.keeper.runOnce();
    expect(keeper.events("liquidated").length).toBeGreaterThan(0);
    expect(keeper.events("liquidated")[0]).toMatchObject({account: risky});
  });
});
