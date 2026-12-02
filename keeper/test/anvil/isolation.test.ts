import {type Address, custom, http} from "viem";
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

describe("a failing market", () => {
  let node: LocalNode;
  let sys: TestSystem;
  let broken: TestMarket;
  let working: TestMarket;
  let keeper: TestKeeper;
  let brokenAccount: Address;
  let workingAccount: Address;
  let brokenSize: bigint;
  let workingSize: bigint;

  beforeAll(async () => {
    node = await startNode();
    sys = await deploySystem(node, 2);
    const [a, b] = sys.markets;
    if (a === undefined || b === undefined) throw new Error("markets missing");
    broken = a;
    working = b;
    brokenAccount = await openLong(sys, broken, 1_000_000_000n, 2000n);
    workingAccount = await openLong(sys, working, 1_000_000_000n, 2000n);

    const mover = await sys.newAccount();
    await setPoolTick(sys, broken, ONE_USDC_TICK - 8000, mover);
    await setPoolTick(sys, working, ONE_USDC_TICK - 8000, mover);
    await pushUntilLiquidatable(sys, broken, brokenAccount, mover);
    await pushUntilLiquidatable(sys, working, workingAccount, mover);
    brokenSize = await positionSize(sys, broken, brokenAccount);
    workingSize = await positionSize(sys, working, workingAccount);

    // Every RPC request that names the broken market fails, as when its calls keep erroring.
    const inner = http(node.url)({chain: node.chain, retryCount: 0});
    const needle = broken.address.slice(2).toLowerCase();
    const transport = custom({
      request: async ({method, params}: {method: string; params?: unknown}) => {
        if (JSON.stringify(params ?? []).toLowerCase().includes(needle)) {
          throw new Error("market unreachable");
        }
        return inner.request({method, params} as never);
      },
    });
    keeper = await startKeeper(sys, {transport});
    await keeper.keeper.runOnce();
  });

  afterAll(async () => {
    await node?.stop();
  });

  it("logs the failing market and moves on", async () => {
    const errors = keeper.events("market_error");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.market).toBe(broken.address);
    expect(await positionSize(sys, broken, brokenAccount)).toBe(brokenSize);
  });

  it("still liquidates on the other market in the same pass", async () => {
    const liquidated = keeper.events("liquidated");
    expect(liquidated).toHaveLength(1);
    expect(liquidated[0]?.market).toBe(working.address);
    expect(liquidated[0]?.account).toBe(workingAccount);
    expect(await positionSize(sys, working, workingAccount)).toBeLessThan(workingSize);
  });
});
