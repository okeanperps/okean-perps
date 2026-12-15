import {type Address, encodeAbiParameters, encodeEventTopics, parseEther, zeroAddress} from "viem";
import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {loadConfig} from "../../src/config.js";
import {createContext} from "../../src/context.js";
import {DemoPrices, LOW_TEST_DOLLARS, SWAP_GAS_BUDGET} from "../../src/demo/prices.js";
import {sqrtPriceAtTick, uniswapPoolAbi} from "../../src/demo/uniswap.js";
import {createLogger} from "../../src/log.js";
import type {SendOutcome, WriteRequest} from "../../src/tx.js";
import {randomAddress} from "../random.js";

const INITIAL_TICK = -276_300;
const LIQUIDITY = 1_175_843_152_897_600_309n;
const GAS_PRICE = 10_000_000n;

interface FakeState {
  gas: bigint;
  dollars: bigint;
  tokens: bigint;
  nextClaimAt: bigint;
  /** Each pool's current tick, in its own orientation. */
  ticks: number[];
}

/**
 * A chain with three launches: two demo pools the deployer launched (the test dollar as token1
 * in one, token0 in the other), and one launched by someone else that is not a demo market.
 */
function setup(state: Partial<FakeState> = {}, random: () => number = () => 0.9) {
  const s: FakeState = {
    gas: parseEther("1"),
    dollars: 24_000_000_000n,
    tokens: parseEther("979000"),
    nextClaimAt: 1n,
    ticks: [INITIAL_TICK, -INITIAL_TICK],
    ...state,
  };
  const deployer = randomAddress();
  const d = {
    factory: randomAddress(),
    launcher: randomAddress(),
    testDollar: randomAddress(),
    swapRouter: randomAddress(),
  };
  const dex = randomAddress();
  const launches = [0, 1, 2].map((i) => ({
    token: randomAddress(),
    pool: randomAddress(),
    creator: i === 2 ? randomAddress() : deployer,
  }));
  const markets = launches.map(() => randomAddress());
  const adapters = launches.map(() => randomAddress());
  const poolIndex = (a: Address) => launches.findIndex((l) => l.pool === a);

  const readContract = ({address, functionName, args = []}: {address: Address; functionName: string; args?: readonly unknown[]}) => {
    const value = ((): unknown => {
      switch (functionName) {
        case "dexFactory":
        case "factory":
          return dex;
        case "usdc":
          return d.testDollar;
        case "launchCount":
          return BigInt(launches.length);
        case "INITIAL_TICK":
          return INITIAL_TICK;
        case "RANGE_TICKS":
          return 360;
        case "launchAt":
          return launches[Number(args[0])];
        case "marketOf":
          return markets[launches.findIndex((l) => l.pool === args[0])] ?? zeroAddress;
        case "info":
          return {adapter: adapters[markets.indexOf(args[0] as Address)], tier: 0};
        case "moveCapBps":
          return 100n;
        case "token1":
          return poolIndex(address) === 0 ? d.testDollar : launches[poolIndex(address)]!.token;
        case "fee":
          return 3000;
        case "symbol":
          return `OTT${launches.findIndex((l) => l.token === address) + 1}`;
        case "decimals":
          return address === d.testDollar ? 6 : 18;
        case "balanceOf":
          return address === d.testDollar ? s.dollars : s.tokens;
        case "nextClaimAt":
          return s.nextClaimAt;
        case "allowance":
          return 0n;
        case "slot0": {
          const tick = s.ticks[poolIndex(address)]!;
          return [sqrtPriceAtTick(tick), tick, 0, 0, 0, 0, true];
        }
        case "liquidity":
          return LIQUIDITY;
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    })();
    return Promise.resolve(value);
  };
  const publicClient = {
    readContract,
    getBlock: () => Promise.resolve({timestamp: 1_000_000n}),
    getGasPrice: () => Promise.resolve(GAS_PRICE),
    getBalance: () => Promise.resolve(s.gas),
  };

  const sends: WriteRequest[] = [];
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>)});
  const sender = {
    send: (req: WriteRequest): Promise<SendOutcome> => {
      sends.push(req);
      if (req.functionName === "claim") s.dollars += 25_000_000_000n;
      if (req.functionName === "exactInputSingle") {
        // Log the confirmed line the way the real sender does, with a Swap event to read.
        const pool = req.fields.pool as Address;
        const params = req.args[0] as {amountIn: bigint};
        // 20 ticks above the start, in the pool's own orientation.
        const after = poolIndex(pool) === 0 ? INITIAL_TICK + 20 : -INITIAL_TICK - 20;
        const receipt = {
          logs: [
            {
              address: pool,
              topics: encodeEventTopics({abi: uniswapPoolAbi, eventName: "Swap", args: {sender: d.swapRouter, recipient: deployer}}),
              data: encodeAbiParameters(
                [{type: "int256"}, {type: "int256"}, {type: "uint160"}, {type: "uint128"}, {type: "int24"}],
                [params.amountIn, -1n, sqrtPriceAtTick(after), LIQUIDITY, after],
              ),
              blockNumber: 1n,
              logIndex: 0,
              transactionHash: `0x${"11".repeat(32)}`,
              transactionIndex: 0,
              blockHash: `0x${"22".repeat(32)}`,
              removed: false,
            },
          ],
        };
        log.info(req.action, {...req.fields, ...req.details?.(receipt as never)});
      }
      return Promise.resolve({status: "confirmed"});
    },
  };

  const {config} = loadConfig({
    RPC_URL: "https://rpc.example.com",
    MAX_FEE_GWEI: "1",
    CHAIN_ID: "46630",
    KEEPER_PRIVATE_KEY: generatePrivateKey(),
    DEMO_PRICES: "1",
    DEMO_PRICES_PRIVATE_KEY: generatePrivateKey(),
  });
  const ctx = createContext(publicClient as never, sender as never, config, log);
  let now = 0;
  const pauses: number[] = [];
  const demo = new DemoPrices({
    ctx,
    sender: sender as never,
    account: deployer,
    deployments: d,
    intervalS: 600,
    random,
    sleep: (ms) => {
      pauses.push(ms);
      return Promise.resolve();
    },
    now: () => now,
  });
  return {
    demo,
    s,
    d,
    launches,
    deployer,
    sends,
    lines,
    pauses,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const events = (lines: Record<string, unknown>[]) => lines.map((l) => l.event);

describe("demo price moves", () => {
  it("finds the deployer's demo pools and swaps once in each", async () => {
    const t = setup();
    const summary = await t.demo.runRound();
    expect(summary).toEqual({outcome: "swapped", swaps: 2});

    const pools = t.lines.find((l) => l.event === "demo_pools") as {count: number};
    expect(pools.count).toBe(2);
    const swaps = t.sends.filter((r) => r.functionName === "exactInputSingle");
    expect(swaps.map((r) => r.fields.pool)).toEqual([t.launches[0]!.pool, t.launches[1]!.pool]);
    // The router gets an allowance once per token it takes.
    expect(t.sends.filter((r) => r.functionName === "approve")).toHaveLength(2);
    // A pause between the two pools, so the round never bursts.
    expect(t.pauses).toEqual([2000]);

    // random() of 0.9 draws a positive step: both prices go up, bought with test dollars, and
    // each swap stops at its price limit, on the right side of the current price.
    for (const [i, req] of swaps.entries()) {
      const p = req.args[0] as {tokenIn: Address; tokenOut: Address; sqrtPriceLimitX96: bigint; recipient: Address};
      expect(req.fields.direction).toBe("up");
      expect(p.tokenIn).toBe(t.d.testDollar);
      expect(p.tokenOut).toBe(t.launches[i]!.token);
      expect(p.recipient).toBe(t.deployer);
      const now = sqrtPriceAtTick(t.s.ticks[i]!);
      // Test dollar as token1: the pool's price rises; as token0, it falls.
      if (i === 0) expect(p.sqrtPriceLimitX96).toBeGreaterThan(now);
      else expect(p.sqrtPriceLimitX96).toBeLessThan(now);
    }
  });

  it("logs one line per swap with pool, direction, size and prices, and no account", async () => {
    const t = setup();
    await t.demo.runRound();
    const swapLines = t.lines.filter((l) => l.event === "demo_swap");
    expect(swapLines).toHaveLength(2);
    for (const line of swapLines) {
      expect(line).toMatchObject({direction: "up", sizeToken: "testDollar", priceBefore: "1.002405"});
      expect(line.pool).toMatch(/^0x/);
      expect(typeof line.size).toBe("string");
      expect(line.priceAfter).toMatch(/^1\.00\d{4}$/);
      expect(line.time).toMatch(/Z$/);
    }
    const all = JSON.stringify(t.lines).toLowerCase();
    expect(all).not.toContain(t.deployer.slice(2).toLowerCase());
  });

  it("skips the round with a warning when gas is low", async () => {
    const neededForTwo = 2n * SWAP_GAS_BUDGET * GAS_PRICE * 2n;
    const t = setup({gas: neededForTwo - 1n});
    expect(await t.demo.runRound()).toEqual({outcome: "low_balance", swaps: 0});
    expect(t.sends).toHaveLength(0);
    const warn = t.lines.find((l) => l.event === "demo_low_balance")!;
    expect(warn).toMatchObject({level: "warn", asset: "gas", balance: String(neededForTwo - 1n)});
  });

  it("claims the faucet when test dollars run low, then swaps", async () => {
    const t = setup({dollars: LOW_TEST_DOLLARS - 1n, nextClaimAt: 0n});
    expect(await t.demo.runRound()).toEqual({outcome: "swapped", swaps: 2});
    expect(t.sends[0]!.functionName).toBe("claim");
    expect(t.sends.filter((r) => r.functionName === "claim")).toHaveLength(1);
  });

  it("skips the round when test dollars are short and the faucet is cooling down", async () => {
    const t = setup({dollars: 1_000n, nextClaimAt: 1_800_000_000n});
    expect(await t.demo.runRound()).toEqual({outcome: "low_balance", swaps: 0});
    expect(t.sends).toHaveLength(0);
    expect(t.lines.find((l) => l.event === "demo_low_balance")).toMatchObject({asset: "testDollar"});
  });

  it("skips the round when a token to sell is short", async () => {
    // random() of 0.25 draws a step of about zero, so the pull back to the start decides: from
    // above the start, both prices head down and the tokens are sold.
    const t = setup({tokens: 1n, ticks: [INITIAL_TICK + 100, -INITIAL_TICK - 100]}, () => 0.25);
    expect(await t.demo.runRound()).toEqual({outcome: "low_balance", swaps: 0});
    expect(t.lines.find((l) => l.event === "demo_low_balance")).toMatchObject({asset: "OTT1"});
    expect(t.sends.filter((r) => r.functionName === "exactInputSingle")).toHaveLength(0);
  });

  it("runs once per interval and never throws", async () => {
    const t = setup();
    expect(await t.demo.runIfDue()).toEqual({outcome: "swapped", swaps: 2});
    expect(await t.demo.runIfDue()).toBeUndefined();
    t.advance(599_999);
    expect(await t.demo.runIfDue()).toBeUndefined();
    t.advance(1);
    // A failing read is logged, and the keeper carries on.
    t.s.ticks = [];
    await expect(t.demo.runIfDue()).resolves.toBeUndefined();
    expect(events(t.lines)).toContain("demo_error");
  });
});
