import {
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  ierc20MetadataAbi,
  iUniswapV3PoolLaunchAbi,
  iUniswapV3PoolTicksAbi,
  marketFactoryAbi,
} from "@/generated/abis";
import { describe, expect, it, vi } from "vitest";
import type { ListedPool } from "@/lib/launchPoolList";
import { readLaunchablePools } from "@/lib/launchablePools";
import { capFor, harmonicLiquidity, moveCost, quotePrice } from "@/lib/poolDepth";
import type { TierParams } from "@/lib/trade";
import { randomAddress, USDC } from "./fixtures";

const NOW = 1_000_000n;
const DAY = 86_400n;
const Q128 = 2n ** 128n;
/** About 1 stablecoin per token for an 18-decimal token0 and a 6-decimal stablecoin token1. */
const TICK = -276_324;
const FACTORY = randomAddress();
const STABLE = randomAddress();

const GUARDED: TierParams = {
  maxLeverage: 3n,
  maintenanceMarginBps: 1667n,
  skewCapRatioBps: 5000n,
  maxFundingBpsPerHour: 10n,
  maxSkewFeeBps: 50n,
  minCreatorStake: 2000n * USDC,
  liquidationTargetBps: 2500n,
  minPoolAge: DAY,
  minMoveCost: 10_000n * USDC,
  openInterestShareBps: 2500n,
  moveCapBps: 100n,
};

interface FakePool {
  listed: ListedPool;
  liquidity: bigint;
  /** Seconds of readings the pool keeps. */
  keeps: bigint;
  decimals?: number;
  registeredAt?: bigint;
  /** Liquidity between registration and now, when it differs from `liquidity`. */
  watchedLiquidity?: bigint;
  market?: Address;
  ticksFail?: boolean;
  preview?: readonly [bigint, bigint];
}

const perLiquidityAt = (t: bigint, liquidity: bigint) => (t * Q128) / liquidity;

function pool(
  name: string,
  liquidity: bigint,
  extra: Partial<FakePool> = {},
): FakePool & {
  name: string;
} {
  return {
    name,
    listed: {
      address: randomAddress(),
      token: randomAddress(),
      fee: 3000,
      tickSpacing: 60,
      stableIsToken1: true,
    },
    liquidity,
    keeps: 2n * DAY,
    ...extra,
  };
}

/** A chain holding `pools`, read one call at a time unless `multicall` is set. */
function chain(pools: Array<FakePool & { name: string }>, multicall = false) {
  const byPool = new Map(pools.map((p) => [p.listed.address, p]));
  const byToken = new Map(pools.map((p) => [p.listed.token, p]));
  const readContract = vi.fn(
    async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }): Promise<unknown> => {
      if (address === FACTORY) {
        const p = byPool.get(args[0] as Address);
        if (functionName === "usdc") return STABLE;
        if (functionName === "marketOf") return p?.market ?? zeroAddress;
        if (functionName === "registration") {
          // The whole struct, as the factory returns it.
          const rest = {
            tickCumulative: 0n,
            token: p?.listed.token ?? zeroAddress,
            usdcIsToken1: true,
          };
          if (!p?.registeredAt) return { ...rest, registeredAt: 0n, secondsPerLiquidityX128: 0n };
          const elapsed = NOW - p.registeredAt;
          const nowReading = perLiquidityAt(NOW, p.liquidity);
          return {
            ...rest,
            registeredAt: p.registeredAt,
            secondsPerLiquidityX128:
              nowReading - perLiquidityAt(elapsed, p.watchedLiquidity ?? p.liquidity),
          };
        }
        if (functionName === "preview") {
          if (!p?.preview) throw new Error("reverted");
          return p.preview;
        }
      }
      if (address === STABLE && functionName === "decimals") return 6;
      const t = byToken.get(address);
      if (t) {
        if (functionName === "name") return `${t.name} Token`;
        if (functionName === "symbol") return t.name;
        if (functionName === "decimals") return t.decimals ?? 18;
      }
      const p = byPool.get(address);
      if (p) {
        if (functionName === "observe") {
          const agos = args[0] as number[];
          if (agos.some((ago) => BigInt(ago) > p.keeps)) throw new Error("OLD");
          return [
            agos.map((ago) => BigInt(TICK) * (NOW - BigInt(ago))),
            agos.map((ago) => perLiquidityAt(NOW - BigInt(ago), p.liquidity)),
          ];
        }
        if (functionName === "tickBitmap") {
          if (p.ticksFail) throw new Error("reverted");
          return 0n;
        }
      }
      throw new Error(`unexpected read ${functionName} at ${address}`);
    },
  );
  // Multicall3's aggregate3, answered call by call from the same state.
  const abis = [
    marketFactoryAbi,
    iUniswapV3PoolLaunchAbi,
    iUniswapV3PoolTicksAbi,
    ierc20MetadataAbi,
  ];
  const callFn = vi.fn(async ({ data }: { to: Address; data: Hex }) => {
    const { args } = decodeFunctionData({ abi: multicall3Abi, data });
    const calls = args![0] as ReadonlyArray<{ target: Address; callData: Hex }>;
    const answers = await Promise.all(
      calls.map(async ({ target, callData }) => {
        const abi = abis.find((a) => {
          try {
            decodeFunctionData({ abi: a, data: callData });
            return true;
          } catch {
            return false;
          }
        })!;
        const decoded = decodeFunctionData({ abi, data: callData });
        try {
          const result = await readContract({
            address: target,
            functionName: decoded.functionName,
            args: decoded.args as readonly unknown[] | undefined,
          });
          return {
            success: true,
            returnData: encodeFunctionResult({
              abi,
              functionName: decoded.functionName,
              result,
            } as Parameters<typeof encodeFunctionResult>[0]),
          };
        } catch {
          return { success: false, returnData: "0x" as Hex };
        }
      }),
    );
    return {
      data: encodeFunctionResult({
        abi: multicall3Abi,
        functionName: "aggregate3",
        result: answers,
      }),
    };
  });
  const client = {
    getBlock: vi.fn(async () => ({ number: 123n, timestamp: NOW })),
    getCode: vi.fn(async () => (multicall ? "0x6080" : undefined)),
    readContract,
    call: callFn,
  } as unknown as PublicClient;
  return { client, readContract, multicall: callFn };
}

/** What the factory would reckon for a steady pool over 30 minutes: PoolDepth's formulas. */
function steadyCost(liquidity: bigint) {
  const recent = harmonicLiquidity(
    1800n,
    perLiquidityAt(NOW - 1800n, liquidity),
    perLiquidityAt(NOW, liquidity),
  );
  return moveCost(TICK, recent, true);
}

describe("readLaunchablePools", () => {
  const deep = pool("DEEP", 2n * 10n ** 19n);
  const middle = pool("MID", 10n ** 19n, { registeredAt: NOW - 3_600n });
  // The factory's figure sits under the 30-minute bound, as a band can only lower it.
  const ready = pool("READY", 4n * 10n ** 19n, {
    registeredAt: NOW - DAY - 60n,
    preview: [300_000n * USDC, 75_000n * USDC],
  });
  const dragged = pool("DRAG", 2n * 10n ** 19n, {
    registeredAt: NOW - 7_200n,
    watchedLiquidity: 2n * 10n ** 18n,
  });
  const shallow = pool("SHALLOW", 10n ** 17n);
  const marketed = pool("MKT", 2n * 10n ** 19n, { market: randomAddress() });
  const noHistory = pool("NEW", 2n * 10n ** 19n, { keeps: 600n });
  const manyDecimals = pool("WIDE", 2n * 10n ** 19n, { decimals: 24 });
  const unreadable = pool("TICKS", 2n * 10n ** 19n, { ticksFail: true });
  const shortHistory = pool("SHORT", 2n * 10n ** 19n, { keeps: 3_600n });
  const all = [
    shallow,
    middle,
    marketed,
    deep,
    noHistory,
    ready,
    manyDecimals,
    unreadable,
    dragged,
    shortHistory,
  ];

  it("keeps only pools deep enough for Guarded, deepest first", async () => {
    const { client } = chain(all);
    const read = await readLaunchablePools(
      client,
      FACTORY,
      all.map((p) => p.listed),
      GUARDED,
    );
    expect(read.blockTime).toBe(NOW);
    expect(read.pools.map((p) => p.symbol)).toEqual(["READY", "DEEP", "SHORT", "MID", "DRAG"]);
    for (const [a, b] of read.pools.slice(1).map((p, i) => [read.pools[i]!, p] as const)) {
      expect(a.moveCost).toBeGreaterThanOrEqual(b.moveCost);
    }
  });

  it("puts each pool at the step the factory's rules give it", async () => {
    const { client } = chain(all);
    const { pools } = await readLaunchablePools(
      client,
      FACTORY,
      all.map((p) => p.listed),
      GUARDED,
    );
    const bySymbol = new Map(pools.map((p) => [p.symbol, p]));
    expect(bySymbol.get("DEEP")!.stage).toEqual({ kind: "unregistered" });
    expect(bySymbol.get("MID")!.stage).toEqual({
      kind: "watching",
      registeredAt: NOW - 3_600n,
      readyAt: NOW - 3_600n + DAY,
    });
    expect(bySymbol.get("READY")!.stage).toEqual({ kind: "ready", registeredAt: NOW - DAY - 60n });
  });

  it("takes the factory's own preview once the watch period has passed", async () => {
    const { client } = chain([ready]);
    const { pools } = await readLaunchablePools(client, FACTORY, [ready.listed], GUARDED);
    expect(pools[0]).toMatchObject({
      depthSource: "factory",
      moveCost: 300_000n * USDC,
      guardedCap: 75_000n * USDC,
    });
  });

  it("works out the depth as the factory does before then", async () => {
    const { client } = chain([deep]);
    const { pools } = await readLaunchablePools(client, FACTORY, [deep.listed], GUARDED);
    const cost = steadyCost(deep.liquidity);
    expect(pools[0]).toMatchObject({
      depthSource: "computed",
      moveCost: cost,
      guardedCap: capFor(cost, GUARDED.openInterestShareBps),
      name: "DEEP Token",
      twapPrice: quotePrice(TICK, true, 18, 6),
    });
    expect(Number(cost) / 1e6).toBeGreaterThan(190_000);
  });

  it("counts the thinner liquidity since registration, as the factory does", async () => {
    const { client } = chain([dragged]);
    const { pools } = await readLaunchablePools(client, FACTORY, [dragged.listed], GUARDED);
    const watched = harmonicLiquidity(
      7_200n,
      perLiquidityAt(NOW, dragged.liquidity) - perLiquidityAt(7_200n, dragged.watchedLiquidity!),
      perLiquidityAt(NOW, dragged.liquidity),
    );
    expect(pools[0]!.moveCost).toBe(moveCost(TICK, watched, true));
    expect(pools[0]!.moveCost).toBeLessThan(steadyCost(dragged.liquidity));
  });

  it("charts a day where the pool keeps one, else its last 30 minutes", async () => {
    const { client } = chain([deep, shortHistory]);
    const { pools } = await readLaunchablePools(
      client,
      FACTORY,
      [deep.listed, shortHistory.listed],
      GUARDED,
    );
    const [day, half] = [
      pools.find((p) => p.symbol === "DEEP")!,
      pools.find((p) => p.symbol === "SHORT")!,
    ];
    expect(day.history).toHaveLength(24);
    expect(day.history.at(-1)!.time).toBe(Number(NOW));
    expect(half.history).toHaveLength(10);
    expect(half.history[0]!.time).toBe(Number(NOW) - 1_620);
    for (const point of [...day.history, ...half.history]) {
      expect(point.price).toBe(quotePrice(TICK, true, 18, 6));
    }
  });

  it("reads through Multicall3 in a few calls where the chain has it", async () => {
    const { client, multicall } = chain(all, true);
    const viaMulticall = await readLaunchablePools(
      client,
      FACTORY,
      all.map((p) => p.listed),
      GUARDED,
    );
    expect(multicall.mock.calls.length).toBeLessThanOrEqual(4);
    const { client: plain } = chain(all);
    const oneByOne = await readLaunchablePools(
      plain,
      FACTORY,
      all.map((p) => p.listed),
      GUARDED,
    );
    expect(viaMulticall).toEqual(oneByOne);
  });

  it("reads nothing more when the list is empty", async () => {
    const { client, readContract } = chain([]);
    expect((await readLaunchablePools(client, FACTORY, [], GUARDED)).pools).toEqual([]);
    expect(readContract.mock.calls.map(([c]) => c.functionName)).toEqual(["usdc", "decimals"]);
  });
});
