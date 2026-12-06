/**
 * Pools that could become markets: the stablecoin's Uniswap v3 pools on the factory the market
 * factory accepts (listed at build time by scripts/launch-pools.mjs, with each pool's token, fee
 * and tick spacing from its creation log), read live and kept only when deep enough for the
 * Guarded tier. These are pools, not markets; every figure is read from the chain at one block.
 */
import {
  decodeFunctionResult,
  encodeFunctionData,
  multicall3Abi,
  zeroAddress,
  type Abi,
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
import {
  bandLiquidity,
  bandRange,
  boundaryTicks,
  capFor,
  harmonicLiquidity,
  HISTORY_WINDOW,
  meanTick,
  MIN_TICK_SPACING,
  moveCost,
  quotePrice,
} from "./poolDepth";
import type { ListedPool } from "./launchPoolList";
import { TIER_INDEX, type TierParams } from "./trade";

export type PoolStage =
  /** Never registered: registering starts the watch period. */
  | { kind: "unregistered" }
  /** Registered; Guarded can launch at `readyAt` (UTC seconds). */
  | { kind: "watching"; registeredAt: bigint; readyAt: bigint }
  /** Watched long enough: a Guarded market can launch now. */
  | { kind: "ready"; registeredAt: bigint };

export interface PricePoint {
  /** UTC seconds at the end of the averaging interval. */
  time: number;
  /** Stablecoin per whole token, 18 decimals. */
  price: bigint;
}

export interface LaunchablePool {
  pool: Address;
  token: Address;
  name: string | null;
  symbol: string | null;
  /** Fee level in hundredths of a basis point, e.g. 3000 for 0.30%. */
  fee: number;
  stage: PoolStage;
  /** Stablecoin (raw units) it costs to move the pool's price 2%, as the factory reckons it. */
  moveCost: bigint;
  /** The open-interest cap a Guarded market launched now would get. */
  guardedCap: bigint;
  /**
   * "factory": from the factory's own `preview`. "computed": the factory refuses to answer before
   * the watch period ends, so this is the same calculation done here (see poolDepth.ts); for a pool
   * not registered yet it covers the last 30 minutes only.
   */
  depthSource: "factory" | "computed";
  /** 30-minute time-averaged price: stablecoin per whole token, 18 decimals. */
  twapPrice: bigint;
  /** Time-averaged prices, oldest first, for a small chart. */
  history: PricePoint[];
}

export interface LaunchablePoolsRead {
  /** UTC seconds of the block everything was read at. */
  blockTime: bigint;
  /** Deepest first. */
  pools: LaunchablePool[];
}

/** The chart: hourly averages over a day, or 3-minute averages over the 30 minutes every pool here has. */
const HISTORY_PLANS: ReadonlyArray<{ span: number; step: number }> = [
  { span: 24 * 3600, step: 3600 },
  { span: HISTORY_WINDOW, step: 180 },
];

/** The usual Multicall3 address, deployed on both mainnets; checked on chain before use. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** Calldata bytes per Multicall3 call; a few calls cover every pool. */
const MULTICALL_BYTES = 48_000;

interface Call {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}

/** Reads encoded or decoded between pauses: small enough that no step holds up the page. */
const STEP = 25;

/** Lets the page handle input and paint before the next step of work. */
function pause(): Promise<void> {
  return new Promise((resume) => setTimeout(resume, 0));
}

/** Work between pauses, in milliseconds: well under the 50 ms that counts as a long task. */
const SLICE_MS = 8;

/**
 * `flatMap`, pausing whenever a slice of work has run, so working through every pool never blocks
 * the page: each pool's depth and price history take a few hundred integer steps.
 */
async function flatMapPaused<T, U>(
  items: readonly T[],
  each: (item: T, index: number) => U[],
): Promise<U[]> {
  const out: U[] = [];
  let since = performance.now();
  for (const [i, item] of items.entries()) {
    out.push(...each(item, i));
    if (performance.now() - since > SLICE_MS) {
      await pause();
      since = performance.now();
    }
  }
  return out;
}

/**
 * Many reads at one block, in order; null for a read that reverts. Through Multicall3 when the chain
 * has it, so a page sends a few requests rather than hundreds a public RPC would refuse. The calls
 * are encoded and the answers decoded a few at a time, with pauses between, so reading many pools
 * never blocks the page for long.
 */
async function readMany(
  client: PublicClient,
  calls: readonly Call[],
  blockNumber: bigint,
  multicall: boolean,
): Promise<unknown[]> {
  if (calls.length === 0) return [];
  if (!multicall) {
    return Promise.all(
      calls.map((c) =>
        client
          .readContract({ ...c, blockNumber } as Parameters<PublicClient["readContract"]>[0])
          .catch(() => null),
      ),
    );
  }

  const encoded: Array<{ target: Address; allowFailure: true; callData: Hex }> = [];
  for (const [i, c] of calls.entries()) {
    encoded.push({
      target: c.address,
      allowFailure: true,
      callData: encodeFunctionData({ abi: c.abi, functionName: c.functionName, args: c.args }),
    });
    if (i % STEP === STEP - 1) await pause();
  }
  // Groups of about MULTICALL_BYTES of calldata, one eth_call each, sent together.
  const groups: (typeof encoded)[] = [[]];
  let bytes = 0;
  for (const call of encoded) {
    if (bytes > MULTICALL_BYTES && groups.at(-1)!.length > 0) {
      groups.push([]);
      bytes = 0;
    }
    groups.at(-1)!.push(call);
    bytes += (call.callData.length - 2) / 2;
  }
  const answers = (
    await Promise.all(
      groups.map(async (group) => {
        const { data } = await client.call({
          to: MULTICALL3,
          data: encodeFunctionData({
            abi: multicall3Abi,
            functionName: "aggregate3",
            args: [group],
          }),
          blockNumber,
        });
        return decodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          data: data!,
        });
      }),
    )
  ).flat();

  const results: unknown[] = [];
  for (const [i, c] of calls.entries()) {
    const answer = answers[i]!;
    let value: unknown = null;
    if (answer.success && answer.returnData !== "0x") {
      try {
        value = decodeFunctionResult({
          abi: c.abi,
          functionName: c.functionName,
          data: answer.returnData,
        });
      } catch {
        value = null;
      }
    }
    results.push(value);
    if (i % STEP === STEP - 1) await pause();
  }
  return results;
}

type Observed = readonly [readonly bigint[], readonly bigint[]];
interface Registration {
  registeredAt: bigint;
  secondsPerLiquidityX128: bigint;
}

const observe = (pool: Address, secondsAgos: number[]): Call => ({
  address: pool,
  abi: iUniswapV3PoolLaunchAbi,
  functionName: "observe",
  args: [secondsAgos],
});

/** Reads the pools in `pools` and keeps those deep enough for the Guarded tier, deepest first. */
export async function readLaunchablePools(
  client: PublicClient,
  factory: Address,
  pools: readonly ListedPool[],
  guarded: TierParams,
): Promise<LaunchablePoolsRead> {
  const block = await client.getBlock({ blockTag: "latest" });
  const blockNumber = block.number;
  const now = block.timestamp;
  const code = await client.getCode({ address: MULTICALL3, blockNumber });
  const multicall = code !== undefined && code !== "0x";
  const many = (calls: readonly Call[]) => readMany(client, calls, blockNumber, multicall);

  // 1. Every pool: its 30-minute readings, registration and market.
  const first = await many([
    { address: factory, abi: marketFactoryAbi, functionName: "usdc" },
    ...pools.flatMap((p): Call[] => [
      observe(p.address, [HISTORY_WINDOW, 0]),
      { address: factory, abi: marketFactoryAbi, functionName: "registration", args: [p.address] },
      { address: factory, abi: marketFactoryAbi, functionName: "marketOf", args: [p.address] },
    ]),
  ]);
  const usdc = first[0] as Address | null;
  if (usdc === null) throw new Error("The market factory did not answer.");

  const candidates = await flatMapPaused(pools, (listed, i) => {
    const observed = first[1 + i * 3] as Observed | null;
    const reg = first[2 + i * 3] as Registration | null;
    const market = first[3 + i * 3] as Address | null;
    // PoolDepth.read: a pool that cannot answer for 30 minutes counts as no depth. A pool with a
    // market, live or replaced, is listed with the markets instead.
    if (!observed || !reg || market !== zeroAddress || listed.tickSpacing < MIN_TICK_SPACING) {
      return [];
    }
    const [ticks, perLiquidity] = observed;
    const tick = meanTick(ticks[0]!, ticks[1]!, HISTORY_WINDOW);
    if (tick === null) return [];

    // MarketFactory._launchCap: the lower of the last 30 minutes' liquidity and, once registered,
    // the liquidity since registration. In the block the pool was registered nothing has been
    // watched yet; launch is a watch period away then, so the 30-minute figure stands in.
    const recent = harmonicLiquidity(BigInt(HISTORY_WINDOW), perLiquidity[0]!, perLiquidity[1]!);
    const { registeredAt } = reg;
    const watched =
      registeredAt === 0n || registeredAt === now
        ? recent
        : harmonicLiquidity(now - registeredAt, reg.secondsPerLiquidityX128, perLiquidity[1]!);
    const liquidity = recent < watched ? recent : watched;
    // The band never holds more than `liquidity`, so this bounds the cost from above: a pool below
    // the minimum here needs no tick-table reads.
    if (moveCost(tick, liquidity, listed.stableIsToken1) < guarded.minMoveCost) return [];

    const readyAt = registeredAt + guarded.minPoolAge;
    const stage: PoolStage =
      registeredAt === 0n
        ? { kind: "unregistered" }
        : now < readyAt
          ? { kind: "watching", registeredAt, readyAt }
          : { kind: "ready", registeredAt };
    const range = stage.kind === "ready" ? null : bandRange(tick, listed.tickSpacing);
    return [{ listed, tick, liquidity, stage, range }];
  });

  // 2. Each candidate: the token's name, symbol and decimals, and either the factory's own preview
  //    (once the watch period has passed) or the tick bitmap words PoolBand would read.
  const metaCalls = (c: (typeof candidates)[number]): Call[] => [
    { address: c.listed.token, abi: ierc20MetadataAbi, functionName: "name" },
    { address: c.listed.token, abi: ierc20MetadataAbi, functionName: "symbol" },
    { address: c.listed.token, abi: ierc20MetadataAbi, functionName: "decimals" },
  ];
  const depthCalls = (c: (typeof candidates)[number]): Call[] =>
    c.stage.kind === "ready"
      ? [
          {
            address: factory,
            abi: marketFactoryAbi,
            functionName: "preview",
            args: [c.listed.address, TIER_INDEX.guarded],
          },
        ]
      : (c.range?.words ?? []).map((word) => ({
          address: c.listed.address,
          abi: iUniswapV3PoolTicksAbi,
          functionName: "tickBitmap",
          args: [word],
        }));
  const second = await many([
    { address: usdc, abi: ierc20MetadataAbi, functionName: "decimals" },
    ...candidates.flatMap((c) => [...metaCalls(c), ...depthCalls(c)]),
  ]);
  const usdcDecimals = second[0] as number | null;
  if (usdcDecimals === null) throw new Error("The stablecoin did not answer.");

  type Detailed = (typeof candidates)[number] & {
    name: string | null;
    symbol: string | null;
    decimals: number;
    /** The factory's own [cost, cap], once the watch period has passed. */
    preview: readonly [bigint, bigint] | null;
    /** Boundaries in the band, ascending; null when PoolBand could not read them. */
    boundaries: number[] | null;
  };
  let at = 1;
  const withMeta = await flatMapPaused(candidates, (c): Detailed[] => {
    const [name, symbol, decimals] = second.slice(at, at + 3) as [
      string | null,
      string | null,
      number | null,
    ];
    at += 3;
    const depth = second.slice(at, at + depthCalls(c).length);
    at += depthCalls(c).length;
    // MarketFactory._checkPool refuses a token without decimals or with more than 18.
    if (decimals === null || decimals > 18) return [];
    if (c.stage.kind === "ready") {
      // The factory refuses: the pool cannot answer for 30 minutes any more.
      const preview = depth[0] as readonly [bigint, bigint] | null;
      if (!preview) return [];
      return [{ ...c, name, symbol, decimals, preview, boundaries: [] }];
    }
    // PoolBand: a bitmap it cannot read, or a band beyond the tick range, counts as no depth.
    const words = c.range
      ? c.range.words.map((w, i) => [w, depth[i] as bigint | null] as const)
      : null;
    const boundaries =
      c.range && words && words.every(([, bits]) => bits !== null)
        ? boundaryTicks(
            c.range.first,
            c.range.last,
            c.listed.tickSpacing,
            new Map(words as ReadonlyArray<readonly [number, bigint]>),
          )
        : null;
    return [{ ...c, name, symbol, decimals, preview: null, boundaries }];
  });

  // 3. The net liquidity at each boundary, and a day of price readings where the pool keeps one.
  const daySpan = secondsAgos(HISTORY_PLANS[0]!);
  const third = await many(
    withMeta.flatMap((c): Call[] => [
      ...(c.boundaries ?? []).map((t) => ({
        address: c.listed.address,
        abi: iUniswapV3PoolTicksAbi,
        functionName: "ticks",
        args: [t],
      })),
      observe(c.listed.address, daySpan),
    ]),
  );

  at = 0;
  const priced = await flatMapPaused(withMeta, (c) => {
    const nets = third.slice(at, at + (c.boundaries?.length ?? 0)) as Array<
      readonly [bigint, bigint] | null
    >;
    at += c.boundaries?.length ?? 0;
    const day = third[at++] as Observed | null;

    let cost: bigint;
    let cap: bigint;
    if (c.preview) {
      [cost, cap] = c.preview;
    } else {
      const readable = c.boundaries !== null && nets.every((n) => n !== null);
      const band = readable
        ? bandLiquidity(
            c.tick,
            c.liquidity,
            c.boundaries!.map((tick, i) => ({ tick, net: nets[i]![1] })),
          )
        : 0n;
      cost = moveCost(c.tick, band, c.listed.stableIsToken1);
      cap = capFor(cost, guarded.openInterestShareBps);
    }
    if (cost < guarded.minMoveCost) return [];
    const baseIsToken0 = c.listed.stableIsToken1;
    const price = (tick: number) => quotePrice(tick, baseIsToken0, c.decimals, usdcDecimals);
    return [{ c, cost, cap, price, day }];
  });

  // 4. Pools that keep less than a day: their last 30 minutes.
  const halfHour = secondsAgos(HISTORY_PLANS[1]!);
  const short = priced.filter((p) => !p.day);
  const fourth = await many(short.map((p) => observe(p.c.listed.address, halfHour)));

  const result = await flatMapPaused(priced, ({ c, cost, cap, price, day }): LaunchablePool[] => {
    const readings = day ? { agos: daySpan, observed: day } : null;
    const fallback = day ? null : (fourth[short.findIndex((p) => p.c === c)] as Observed | null);
    const history = readings
      ? pointsFrom(readings.agos, readings.observed, now, price)
      : fallback
        ? pointsFrom(halfHour, fallback, now, price)
        : [];
    return [
      {
        pool: c.listed.address,
        token: c.listed.token,
        name: c.name,
        symbol: c.symbol,
        fee: c.listed.fee,
        stage: c.stage,
        moveCost: cost,
        guardedCap: cap,
        depthSource: c.preview ? "factory" : "computed",
        twapPrice: price(c.tick),
        history,
      },
    ];
  });

  return {
    blockTime: now,
    pools: result.sort((a, b) => (b.moveCost > a.moveCost ? 1 : b.moveCost < a.moveCost ? -1 : 0)),
  };
}

function secondsAgos({ span, step }: { span: number; step: number }): number[] {
  const agos: number[] = [];
  for (let ago = span; ago >= 0; ago -= step) agos.push(ago);
  return agos;
}

/** Time-averaged prices between consecutive readings, oldest first. */
function pointsFrom(
  agos: readonly number[],
  [cumulatives]: Observed,
  now: bigint,
  price: (tick: number) => bigint,
): PricePoint[] {
  const points: PricePoint[] = [];
  for (let i = 1; i < agos.length; i++) {
    const tick = meanTick(cumulatives[i - 1]!, cumulatives[i]!, agos[i - 1]! - agos[i]!);
    if (tick === null) return [];
    points.push({ time: Number(now) - agos[i]!, price: price(tick) });
  }
  return points;
}
