import {type Address, parseEventLogs} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {perpMarketAbi} from "../../src/abi/index.js";
import {deploySystem, ONE_USDC_TICK, openLong, setPoolTick, startKeeper, type TestKeeper, type TestSystem} from "./fixture.js";
import {type LocalNode, startNode} from "./node.js";

/** About a 55% fall in the pool's price. */
const CRASH_TICKS = 8000;
const STEP_SECONDS = 30;
const STEPS = 100;

describe("price crash", () => {
  let node: LocalNode;
  let sys: TestSystem;
  let keeper: TestKeeper;
  let risky: Address;
  let healthy: Address;
  const liquidations: {account: Address; liquidator: Address; sizeClosed: bigint; sizeLeft: bigint}[] = [];
  const keeperReceipts: {status: string}[] = [];

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
    const market = sys.markets[0];
    if (market === undefined) throw new Error("no market");
    healthy = await openLong(sys, market, 1_000_000_000n, 1000n);
    risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    keeper = await startKeeper(sys);

    const mover = await sys.newAccount();
    await setPoolTick(sys, market, ONE_USDC_TICK - CRASH_TICKS, mover);

    const fromBlock = await node.publicClient.getBlockNumber();
    for (let i = 0; i < STEPS; i++) {
      await node.advance(STEP_SECONDS);
      await keeper.keeper.runOnce();
    }
    const logs = await node.publicClient.getLogs({address: market.address, fromBlock});
    for (const event of parseEventLogs({abi: perpMarketAbi, eventName: "Liquidated", logs})) {
      liquidations.push(event.args);
    }
    for (const line of keeper.lines) {
      if (typeof line.tx === "string") {
        const receipt = await node.publicClient.getTransactionReceipt({hash: line.tx as `0x${string}`});
        keeperReceipts.push({status: receipt.status});
      }
    }
  });

  afterAll(async () => {
    await node?.stop();
  });

  const size = async (account: Address) => {
    const market = sys.markets[0];
    if (market === undefined) throw new Error("no market");
    const [s] = await node.publicClient.readContract({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "positions",
      args: [account],
    });
    return s;
  };

  it("pushes the price down in capped steps", () => {
    expect(keeper.events("price_pushed").length).toBeGreaterThan(50);
  });

  it("liquidates the account the crash puts below maintenance", async () => {
    const own = liquidations.filter((l) => l.account === risky);
    expect(own.length).toBeGreaterThan(0);
    for (const l of own) expect(l.liquidator).toBe(keeper.account);
    expect(keeper.events("liquidated").length).toBe(own.length);

    const market = sys.markets[0];
    if (market === undefined) throw new Error("no market");
    const stillBelow = await node.publicClient.readContract({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "isLiquidatable",
      args: [risky],
    });
    expect(stillBelow).toBe(false);
    expect(await size(risky)).toBeLessThan(2000n * 10n ** 18n);
  });

  it("leaves the healthy account alone", async () => {
    expect(liquidations.some((l) => l.account === healthy)).toBe(false);
    expect(await size(healthy)).toBe(1000n * 10n ** 18n);
  });

  it("never sends a transaction that reverts", () => {
    expect(keeperReceipts.length).toBeGreaterThan(0);
    expect(keeperReceipts.every((r) => r.status === "success")).toBe(true);
    expect(keeper.events("tx_reverted")).toHaveLength(0);
    expect(keeper.events("market_error")).toHaveLength(0);
  });
});

/** Ticks the pool falls per step: about 0.3%, slow enough for the mark to keep up. */
const SLIDE_TICKS = 30;
const MAX_SLIDE_STEPS = 300;

describe("slow slide", () => {
  let node: LocalNode;
  const cuts: {account: Address; sizeClosed: bigint; sizeLeft: bigint}[] = [];
  let risky: Address;

  beforeAll(async () => {
    node = await startNode();
    const sys = await deploySystem(node, 1);
    const market = sys.markets[0];
    if (market === undefined) throw new Error("no market");
    risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    const keeper = await startKeeper(sys);
    const mover = await sys.newAccount();

    let tick = ONE_USDC_TICK;
    for (let i = 0; i < MAX_SLIDE_STEPS && cuts.length === 0; i++) {
      tick -= SLIDE_TICKS;
      await setPoolTick(sys, market, tick, mover);
      await node.advance(STEP_SECONDS);
      const before = await node.publicClient.getBlockNumber();
      await keeper.keeper.runOnce();
      const logs = await node.publicClient.getLogs({address: market.address, fromBlock: before + 1n});
      for (const event of parseEventLogs({abi: perpMarketAbi, eventName: "Liquidated", logs})) {
        cuts.push(event.args);
      }
    }
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("gets a partial cut first when the market allows one", () => {
    expect(cuts.length).toBeGreaterThan(0);
    expect(cuts[0]?.account).toBe(risky);
    expect(cuts[0]?.sizeLeft).toBeGreaterThan(0n);
    expect(cuts[0]?.sizeClosed).toBeGreaterThan(0n);
  });
});
