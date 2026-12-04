import {type Address, type Hex, parseEventLogs} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {perpMarketAbi} from "../../src/abi/index.js";
import {
  deploySystem,
  ONE_USDC_TICK,
  openLong,
  openShort,
  positionSize,
  pushUntilLiquidatable,
  setPoolTick,
  startKeeper,
  type TestKeeper,
  type TestMarket,
  type TestSystem,
} from "./fixture.js";
import {type LocalNode, startNode} from "./node.js";

/** How long before closeExpired opens the early pass runs. */
const EARLY = 600;

describe("expired wind-down", () => {
  let node: LocalNode;
  let sys: TestSystem;
  let market: TestMarket;
  let keeper: TestKeeper;
  let healthyLong: Address;
  let healthyShort: Address;
  let risky: Address;
  let earlyLines: Record<string, unknown>[];
  let sizesBefore: bigint[];
  let sizesAfterEarly: bigint[];
  let liquidations: {account: Address; liquidator: Address; sizeLeft: bigint}[];
  let expired: {account: Address; caller: Address}[];
  const keeperReceipts: string[] = [];

  const sizes = () => Promise.all([healthyLong, healthyShort, risky].map((a) => positionSize(sys, market, a)));

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
    const first = sys.markets[0];
    if (first === undefined) throw new Error("no market");
    market = first;
    healthyLong = await openLong(sys, market, 1_000_000_000n, 1000n);
    healthyShort = await openShort(sys, market, 1_000_000_000n, 500n);
    risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    keeper = await startKeeper(sys);
    sizesBefore = await sizes();

    await market.creator.write(market.address, perpMarketAbi, "startWindDown");
    const opensAt = await node.publicClient.readContract({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "closeExpiredOpensAt",
    });
    const now = (await node.publicClient.getBlock()).timestamp;

    // Shortly before closeExpired opens: the keeper must leave every position alone.
    await node.advance(Number(opensAt - now) - EARLY);
    await keeper.keeper.runOnce();
    earlyLines = [...keeper.lines];
    sizesAfterEarly = await sizes();

    // Past the opening, with one account pushed below maintenance by someone else's updates.
    await node.advance(EARLY + 60);
    const mover = await sys.newAccount();
    await setPoolTick(sys, market, ONE_USDC_TICK - 8000, mover);
    await pushUntilLiquidatable(sys, market, risky, mover);

    const fromBlock = await node.publicClient.getBlockNumber();
    await keeper.keeper.runOnce();
    const logs = await node.publicClient.getLogs({address: market.address, fromBlock});
    liquidations = parseEventLogs({abi: perpMarketAbi, eventName: "Liquidated", logs}).map((e) => e.args);
    expired = parseEventLogs({abi: perpMarketAbi, eventName: "PositionExpired", logs}).map((e) => e.args);
    for (const line of keeper.lines) {
      if (typeof line.tx === "string") {
        const receipt = await node.publicClient.getTransactionReceipt({hash: line.tx as Hex});
        keeperReceipts.push(receipt.status);
      }
    }
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("sends nothing before closeExpired opens", () => {
    expect(sizesAfterEarly).toEqual(sizesBefore);
    expect(earlyLines.filter((l) => l.event === "expired_closed" || l.action === "expired_closed")).toEqual([]);
  });

  it("liquidates the account below maintenance before closing anything", () => {
    const own = liquidations.filter((l) => l.account === risky);
    expect(own.length).toBe(1);
    expect(own[0]?.liquidator).toBe(keeper.account);

    const events = keeper.lines.map((l) => l.event);
    const lastLiquidation = events.lastIndexOf("liquidated");
    const firstClose = events.indexOf("expired_closed");
    expect(lastLiquidation).toBeGreaterThan(-1);
    expect(firstClose).toBeGreaterThan(lastLiquidation);
  });

  it("closes every position left once closeExpired opens", async () => {
    expect(await sizes()).toEqual([0n, 0n, 0n]);
    for (const side of ["longSize", "shortSize"] as const) {
      const open = await node.publicClient.readContract({address: market.address, abi: perpMarketAbi, functionName: side});
      expect(open).toBe(0n);
    }

    const leftAfterLiquidation = liquidations.some((l) => l.account === risky && l.sizeLeft > 0n);
    const expected = leftAfterLiquidation ? [healthyLong, healthyShort, risky] : [healthyLong, healthyShort];
    expect(expired.map((e) => e.account).sort()).toEqual([...expected].sort());
    for (const e of expired) expect(e.caller).toBe(keeper.account);
    expect(keeper.events("expired_closed").length).toBe(expected.length);
    expect(keeper.events("pass_done").at(-1)).toMatchObject({expiredCloses: expected.length});
  });

  it("sends only transactions that succeed", () => {
    expect(keeperReceipts.length).toBeGreaterThan(0);
    expect(keeperReceipts.every((s) => s === "success")).toBe(true);
    expect(keeper.events("tx_reverted")).toEqual([]);
    expect(keeper.events("market_error")).toEqual([]);
    expect(keeper.events("skipped")).toEqual([]);
  });
});
