import type {Address} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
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

describe("dry run", () => {
  let node: LocalNode;
  let sys: TestSystem;
  let market: TestMarket;
  let keeper: TestKeeper;
  let risky: Address;
  let sizeBefore: bigint;

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 1);
    const first = sys.markets[0];
    if (first === undefined) throw new Error("no market");
    market = first;
    risky = await openLong(sys, market, 1_000_000_000n, 2000n);
    const mover = await sys.newAccount();
    await setPoolTick(sys, market, ONE_USDC_TICK - 8000, mover);
    await pushUntilLiquidatable(sys, market, risky, mover);
    sizeBefore = await positionSize(sys, market, risky);

    keeper = await startKeeper(sys, {dryRun: true});
    await node.advance(30);
    await keeper.keeper.runOnce();
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("logs what it would send and sends nothing", async () => {
    const would = keeper.events("would_send");
    expect(would.map((l) => l.function)).toContain("liquidate");
    expect(would.find((l) => l.function === "liquidate")?.account).toBe(risky);
    expect(await node.publicClient.getTransactionCount({address: keeper.account})).toBe(0);
    expect(await positionSize(sys, market, risky)).toBe(sizeBefore);
    expect(keeper.events("liquidated")).toHaveLength(0);
  });
});
