import {type Address, erc20Abi, maxUint256, parseEventLogs, type TransactionReceipt, zeroAddress} from "viem";
import {
  marketFactoryAbi,
  priceAdapterAbi,
  testDollarAbi,
  testTokenLauncherAbi,
} from "../abi/index.js";
import {assertDemoPricesChain} from "../chain.js";
import type {KeeperContext} from "../context.js";
import type {DemoDeployments} from "../deployments.js";
import {describeError, sleep} from "../retry.js";
import type {Sender} from "../tx.js";
import {amountToMove, sqrtPriceAtTick, swapRouterAbi, tokenPrice, uniswapPoolAbi} from "./uniswap.js";
import {nextOffset, type WalkParams, walkParams} from "./walk.js";

/** Gas one demo swap is budgeted at when checking the account can pay for a round. */
export const SWAP_GAS_BUDGET = 250_000n;
/** The gas price is taken at twice the current one, for headroom. */
const GAS_PRICE_HEADROOM = 2n;
/** The test-dollar faucet is claimed, when it allows, once the balance is below this. */
export const LOW_TEST_DOLLARS = 5_000_000_000n;
/** Pause between two pools' swaps, so a round never bursts on a rate-limited RPC. */
export const POOL_PAUSE_MS = 2000;
/** Seconds a swap stays valid once sent. */
const SWAP_DEADLINE_S = 600n;

/** One demo market's pool, read once from the launcher, the factory and the adapter. */
export interface DemoPool {
  pool: Address;
  market: Address;
  token: Address;
  symbol: string;
  tokenDecimals: number;
  fee: number;
  /** True when the test dollar is the pool's token1. */
  dollarIsToken1: boolean;
  /** The launch's starting tick, in the pool's own orientation. */
  startTick: number;
  walk: WalkParams;
}

interface Plan {
  pool: DemoPool;
  /** "up" when the token's price rises. */
  direction: "up" | "down";
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  limit: bigint;
  tick: number;
  targetTick: number;
}

export type RoundOutcome = "swapped" | "low_balance" | "no_pools";

export interface RoundSummary {
  outcome: RoundOutcome;
  swaps: number;
}

export interface DemoPricesOptions {
  ctx: KeeperContext;
  /** Sends from the testnet deployer account; separate from the keeper's own sender. */
  sender: Sender;
  /** The deployer account: the demo markets are the pools it launched. Never logged. */
  account: Address;
  deployments: DemoDeployments;
  intervalS: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Wall clock in milliseconds, for tests. */
  now?: () => number;
}

/**
 * Demo price moves, testnets only: every interval, one small swap in each demo market's pool,
 * so its price follows a gentle walk around its starting price (see walk.ts). Nobody else
 * trades in these pools; without this every candle is flat. A round never throws: a failure
 * or a low balance is logged and the keeper carries on.
 */
export class DemoPrices {
  private pools: DemoPool[] | undefined;
  private dollarDecimals = 6;
  private nextAt = 0;
  private readonly random: () => number;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: DemoPricesOptions) {
    // Checked again here, whatever built the options: never on a mainnet.
    assertDemoPricesChain(opts.ctx.config.chainId);
    this.random = opts.random ?? Math.random;
    this.pause = opts.sleep ?? sleep;
    this.now = opts.now ?? Date.now;
  }

  /** Runs a round when one is due. Never throws. */
  async runIfDue(): Promise<RoundSummary | undefined> {
    if (this.now() < this.nextAt) return undefined;
    this.nextAt = this.now() + this.opts.intervalS * 1000;
    try {
      return await this.runRound();
    } catch (err) {
      this.opts.ctx.log.error("demo_error", {reason: describeError(err)});
      return undefined;
    }
  }

  /** The demo pools: those the deployer launched that have a market. Read once. */
  async discover(): Promise<DemoPool[]> {
    if (this.pools !== undefined) return this.pools;
    const {ctx, account, deployments: d} = this.opts;
    const read = <T>(fn: () => Promise<T>) => ctx.read(fn);
    const pc = ctx.publicClient;

    const [dexFactory, routerFactory, launcherDollar, count, initialTick, rangeTicks, dollarDecimals] =
      await read(() =>
        Promise.all([
          pc.readContract({address: d.factory, abi: marketFactoryAbi, functionName: "dexFactory"}),
          pc.readContract({address: d.swapRouter, abi: swapRouterAbi, functionName: "factory"}),
          pc.readContract({address: d.launcher, abi: testTokenLauncherAbi, functionName: "usdc"}),
          pc.readContract({address: d.launcher, abi: testTokenLauncherAbi, functionName: "launchCount"}),
          pc.readContract({address: d.launcher, abi: testTokenLauncherAbi, functionName: "INITIAL_TICK"}),
          pc.readContract({address: d.launcher, abi: testTokenLauncherAbi, functionName: "RANGE_TICKS"}),
          pc.readContract({address: d.testDollar, abi: erc20Abi, functionName: "decimals"}),
        ]),
      );
    if (routerFactory !== dexFactory) throw new Error("Swap router is not on the market factory's DEX");
    if (launcherDollar !== d.testDollar) throw new Error("Launcher pays in another test dollar");
    this.dollarDecimals = dollarDecimals;

    const pools: DemoPool[] = [];
    for (let i = 0n; i < count; i++) {
      const launch = await read(() =>
        pc.readContract({address: d.launcher, abi: testTokenLauncherAbi, functionName: "launchAt", args: [i]}),
      );
      if (launch.creator !== account) continue;
      const market = await read(() =>
        pc.readContract({address: d.factory, abi: marketFactoryAbi, functionName: "marketOf", args: [launch.pool]}),
      );
      if (market === zeroAddress) continue;
      const info = await read(() =>
        pc.readContract({address: d.factory, abi: marketFactoryAbi, functionName: "info", args: [market]}),
      );
      const [capBps, token1, fee, symbol, tokenDecimals] = await read(() =>
        Promise.all([
          pc.readContract({address: info.adapter, abi: priceAdapterAbi, functionName: "moveCapBps"}),
          pc.readContract({address: launch.pool, abi: uniswapPoolAbi, functionName: "token1"}),
          pc.readContract({address: launch.pool, abi: uniswapPoolAbi, functionName: "fee"}),
          pc.readContract({address: launch.token, abi: erc20Abi, functionName: "symbol"}),
          pc.readContract({address: launch.token, abi: erc20Abi, functionName: "decimals"}),
        ]),
      );
      const dollarIsToken1 = token1 === d.testDollar;
      pools.push({
        pool: launch.pool,
        market,
        token: launch.token,
        symbol,
        tokenDecimals,
        fee,
        dollarIsToken1,
        startTick: dollarIsToken1 ? initialTick : -initialTick,
        walk: walkParams(Number(capBps), rangeTicks),
      });
    }
    ctx.log.info("demo_pools", {
      count: pools.length,
      pools: pools.map((p) => ({pool: p.pool, market: p.market, symbol: p.symbol, bound: p.walk.bound, maxStep: p.walk.maxStep})),
    });
    this.pools = pools;
    return pools;
  }

  /** One round: check balances, then one swap per demo pool. */
  async runRound(): Promise<RoundSummary> {
    const {ctx, account, deployments: d} = this.opts;
    const pc = ctx.publicClient;
    const pools = await this.discover();
    if (pools.length === 0) {
      ctx.log.warn("demo_no_pools", {});
      return {outcome: "no_pools", swaps: 0};
    }

    const [block, gasPrice, gas, dollars, ...tokenBalances] = await ctx.read(() =>
      Promise.all([
        pc.getBlock({blockTag: "latest"}),
        pc.getGasPrice(),
        pc.getBalance({address: account}),
        pc.readContract({address: d.testDollar, abi: erc20Abi, functionName: "balanceOf", args: [account]}),
        ...pools.map((p) =>
          pc.readContract({address: p.token, abi: erc20Abi, functionName: "balanceOf", args: [account]}),
        ),
      ]),
    );
    const states = await ctx.read(() =>
      Promise.all(
        pools.map((p) =>
          Promise.all([
            pc.readContract({address: p.pool, abi: uniswapPoolAbi, functionName: "slot0"}),
            pc.readContract({address: p.pool, abi: uniswapPoolAbi, functionName: "liquidity"}),
          ]),
        ),
      ),
    );
    const plans: Plan[] = [];
    pools.forEach((p, i) => {
      const [[sqrtPrice, tick], liquidity] = states[i]!;
      const plan = this.plan(p, sqrtPrice, tick, liquidity);
      if (plan !== undefined) plans.push(plan);
    });

    // Gas: the whole round at twice today's gas price.
    const gasNeeded = BigInt(plans.length) * SWAP_GAS_BUDGET * gasPrice * GAS_PRICE_HEADROOM;
    if (gas < gasNeeded) {
      ctx.log.warn("demo_low_balance", {asset: "gas", balance: gas, needed: gasNeeded});
      return {outcome: "low_balance", swaps: 0};
    }

    // Test dollars buy the tokens on the way up; the faucet tops them up once a day.
    const dollarsNeeded = plans.filter((p) => p.direction === "up").reduce((sum, p) => sum + p.amountIn, 0n);
    let dollarBalance = dollars;
    if (dollarBalance < dollarsNeeded || dollarBalance < LOW_TEST_DOLLARS) {
      dollarBalance = await this.claimFaucet(dollarBalance);
    }
    if (dollarBalance < dollarsNeeded) {
      ctx.log.warn("demo_low_balance", {asset: "testDollar", balance: dollarBalance, needed: dollarsNeeded});
      return {outcome: "low_balance", swaps: 0};
    }
    // The launched tokens pay for the way down.
    for (const plan of plans) {
      if (plan.direction !== "down") continue;
      const balance = tokenBalances[pools.indexOf(plan.pool)]!;
      if (balance < plan.amountIn) {
        ctx.log.warn("demo_low_balance", {asset: plan.pool.symbol, balance, needed: plan.amountIn});
        return {outcome: "low_balance", swaps: 0};
      }
    }

    let swaps = 0;
    for (const [i, plan] of plans.entries()) {
      if (i > 0) await this.pause(POOL_PAUSE_MS);
      if (await this.swap(plan, block.timestamp + SWAP_DEADLINE_S)) swaps++;
    }
    return {outcome: "swapped", swaps};
  }

  /** The swap that takes `pool` to the walk's next target, or undefined when it holds. */
  private plan(pool: DemoPool, sqrtPrice: bigint, tick: number, liquidity: bigint): Plan | undefined {
    const sign = pool.dollarIsToken1 ? 1 : -1;
    const offset = (tick - pool.startTick) * sign;
    const target = nextOffset(offset, pool.walk, this.random);
    if (target === offset) return undefined;
    const targetTick = pool.startTick + target * sign;
    const limit = sqrtPriceAtTick(targetTick);
    const direction = target > offset ? "up" : "down";
    // Up: test dollars buy the token; down: the token is sold for test dollars.
    const [tokenIn, tokenOut] =
      direction === "up" ? [this.opts.deployments.testDollar, pool.token] : [pool.token, this.opts.deployments.testDollar];
    return {
      pool,
      direction,
      tokenIn,
      tokenOut,
      amountIn: amountToMove(liquidity, sqrtPrice, limit, pool.fee),
      limit,
      tick,
      targetTick,
    };
  }

  /** Claims the test-dollar faucet when it allows; returns the balance after. */
  private async claimFaucet(balance: bigint): Promise<bigint> {
    const {ctx, account, sender, deployments: d} = this.opts;
    const pc = ctx.publicClient;
    const nextClaimAt = await ctx.read(() =>
      pc.readContract({address: d.testDollar, abi: testDollarAbi, functionName: "nextClaimAt", args: [account]}),
    );
    if (nextClaimAt !== 0n) return balance;
    const outcome = await sender.send({
      address: d.testDollar,
      abi: testDollarAbi,
      functionName: "claim",
      args: [],
      action: "demo_faucet_claimed",
      fields: {token: d.testDollar},
    });
    if (outcome.status !== "confirmed") return balance;
    return ctx.read(() =>
      pc.readContract({address: d.testDollar, abi: erc20Abi, functionName: "balanceOf", args: [account]}),
    );
  }

  /** Sends one swap, approving the router first when needed. True once confirmed. */
  private async swap(plan: Plan, deadline: bigint): Promise<boolean> {
    const {ctx, account, sender, deployments: d} = this.opts;
    const {pool} = plan;
    const allowance = await ctx.read(() =>
      ctx.publicClient.readContract({
        address: plan.tokenIn,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, d.swapRouter],
      }),
    );
    if (allowance < plan.amountIn) {
      const allowed = await sender.send({
        address: plan.tokenIn,
        abi: erc20Abi,
        functionName: "approve",
        args: [d.swapRouter, maxUint256],
        action: "demo_allowance_set",
        fields: {token: plan.tokenIn, spender: d.swapRouter},
      });
      if (allowed.status !== "confirmed") return false;
    }

    const dollarDecimals = this.dollarDecimals;
    const outcome = await sender.send({
      address: d.swapRouter,
      abi: swapRouterAbi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: plan.tokenIn,
          tokenOut: plan.tokenOut,
          fee: pool.fee,
          recipient: account,
          deadline,
          amountIn: plan.amountIn,
          // The price limit is the protection: the swap stops at the target price.
          amountOutMinimum: 0n,
          sqrtPriceLimitX96: plan.limit,
        },
      ],
      action: "demo_swap",
      fields: {
        pool: pool.pool,
        market: pool.market,
        symbol: pool.symbol,
        direction: plan.direction,
        maxSize: plan.amountIn,
        sizeToken: plan.direction === "up" ? "testDollar" : pool.symbol,
        priceBefore: tokenPrice(plan.tick, pool.dollarIsToken1, pool.tokenDecimals, dollarDecimals),
        targetPrice: tokenPrice(plan.targetTick, pool.dollarIsToken1, pool.tokenDecimals, dollarDecimals),
      },
      details: (receipt) => swapDetails(receipt, pool, dollarDecimals),
    });
    return outcome.status === "confirmed";
  }
}

/** The size actually swapped and the price after, from the pool's Swap event. */
export function swapDetails(receipt: TransactionReceipt, pool: DemoPool, dollarDecimals: number) {
  const swap = parseEventLogs({abi: uniswapPoolAbi, eventName: "Swap", logs: receipt.logs}).find(
    (log) => log.address.toLowerCase() === pool.pool.toLowerCase(),
  );
  if (swap === undefined) return {};
  const {amount0, amount1, tick} = swap.args;
  const paid = amount0 > 0n ? amount0 : amount1;
  return {
    size: paid,
    priceAfter: tokenPrice(tick, pool.dollarIsToken1, pool.tokenDecimals, dollarDecimals),
  };
}
