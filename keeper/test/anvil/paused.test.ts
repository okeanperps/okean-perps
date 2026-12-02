import type {Address} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {priceAdapterAbi} from "../../src/abi/index.js";
import {
  deploySystem,
  ONE_USDC_TICK,
  openLong,
  positionSize,
  pushUntilLiquidatable,
  setPoolTick,
  startKeeper,
  type TestKeeper,
  type TestMarket,
  type TestSystem,
} from "./fixture.js";
import {type LocalNode, startNode} from "./node.js";

const PRICE_PAUSED = 2;
/** Past the 60-minute limit after which liquidations pause. */
const PAST_PAUSE = 61 * 60;

describe("paused price", () => {
  let node: LocalNode;
  let sys: TestSystem;
  let market: TestMarket;
  let keeper: TestKeeper;
  let risky: Address;
  let sizeAtPause: bigint;
  let noncesWhilePaused: number[];
  let statusWhilePaused: number;

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
    const first = sys.markets[0];
    if (first === undefined) throw new Error("no market");
    market = first;
    risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    keeper = await startKeeper(sys);

    const mover = await sys.newAccount();
    await setPoolTick(sys, market, ONE_USDC_TICK - 8000, mover);
    await pushUntilLiquidatable(sys, market, risky, mover);

    // The pool stops answering, so no update is accepted and the price ages past the limit.
    await mover.write(market.pool, sys.poolAbi, "setObserveFails", [true]);
    await node.advance(PAST_PAUSE);
    statusWhilePaused = await node.publicClient.readContract({
      address: market.adapter,
      abi: priceAdapterAbi,
      functionName: "status",
    });
    sizeAtPause = await positionSize(sys, market, risky);

    noncesWhilePaused = [];
    for (let i = 0; i < 3; i++) {
      await keeper.keeper.runOnce();
      noncesWhilePaused.push(await node.publicClient.getTransactionCount({address: keeper.account}));
      await node.advance(30);
    }

    await mover.write(market.pool, sys.poolAbi, "setObserveFails", [false]);
    await node.advance(30);
    await keeper.keeper.runOnce();
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("sends nothing while the price is paused", () => {
    expect(statusWhilePaused).toBe(PRICE_PAUSED);
    expect(noncesWhilePaused).toEqual([0, 0, 0]);
    expect(keeper.events("price_paused")).toHaveLength(1);
    expect(keeper.events("skipped")).toHaveLength(0);
  });

  it("pushes the price and liquidates once the source answers again", async () => {
    expect(keeper.events("price_pushed")).toHaveLength(1);
    expect(keeper.events("price_resumed")).toHaveLength(1);
    const liquidated = keeper.events("liquidated");
    expect(liquidated).toHaveLength(1);
    expect(liquidated[0]?.account).toBe(risky);
    expect(await positionSize(sys, market, risky)).toBeLessThan(sizeAtPause);
  });
});
