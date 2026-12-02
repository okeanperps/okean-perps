import {parseEventLogs} from "viem";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {perpMarketAbi} from "../../src/abi/index.js";
import {deploySystem, openLong, startKeeper, type TestKeeper} from "./fixture.js";
import {type LocalNode, startNode} from "./node.js";

describe("funding settle", () => {
  let node: LocalNode;
  let keeper: TestKeeper;
  let settledOnChain: {account: string; owed: bigint}[];
  let trader: string;

  beforeAll(async () => {
    node = await startNode();
    const sys = await deploySystem(node, 1);
    const market = sys.markets[0];
    if (market === undefined) throw new Error("no market");
    trader = await openLong(sys, market, 1_000_000_000n, 2000n);
    // A threshold of 0.01% of margin, so an hour of funding on a one-sided book reaches it.
    keeper = await startKeeper(sys, {env: {FUNDING_SETTLE_BPS: "1"}});
    await keeper.keeper.runOnce();

    await node.advance(3600);
    const from = await node.publicClient.getBlockNumber();
    await keeper.keeper.runOnce();
    const logs = await node.publicClient.getLogs({address: market.address, fromBlock: from + 1n});
    settledOnChain = parseEventLogs({abi: perpMarketAbi, eventName: "FundingSettled", logs}).map(
      (e) => e.args,
    );
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("settles the crowded side's funding debt once it reaches the threshold", () => {
    const settled = keeper.events("funding_settled");
    expect(settled).toHaveLength(1);
    expect(settled[0]?.account).toBe(trader);
    expect(settledOnChain.some((e) => e.account === trader && e.owed > 0n)).toBe(true);
  });
});
