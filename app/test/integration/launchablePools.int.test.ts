import type { Address } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { marketFactoryAbi } from "@/generated/abis";
import type { ListedPool } from "@/lib/launchPoolList";
import { readLaunchablePools } from "@/lib/launchablePools";
import { readTierParams, type TierParams } from "@/lib/trade";
import { WAD } from "../fixtures";
import { artifact, startChain, type LocalChain } from "./anvil";
import { DEEP, deployFactory, FEE, GUARDED, ONE_USDC_TICK } from "./launch";

let chain: LocalChain;
let factory: Address;
let guarded: TierParams;
/** The stablecoin as token1, with the band thinner above the price; deeper in its last hour. */
let rising: ListedPool;
/** The stablecoin as token0, thinner below the price; shallower in its last hour. */
let falling: ListedPool;
/** Never registered. */
let fresh: ListedPool;

const poolAbi = artifact("MockLaunchPool").abi;

beforeAll(async () => {
  chain = await startChain();
  const deployed = await deployFactory(chain);
  factory = deployed.factory;
  const { usdc, dex } = deployed;
  guarded = (await readTierParams(chain.publicClient, factory)).guarded;

  async function newPool(symbol: string, stableIsToken1: boolean): Promise<ListedPool> {
    const token = await chain.deploy("MockERC20Decimals", [symbol, symbol, 18]);
    const [token0, token1] = stableIsToken1 ? [token, usdc] : [usdc, token];
    const tick = stableIsToken1 ? ONE_USDC_TICK : -ONE_USDC_TICK;
    const address = await chain.deploy("MockLaunchPool", [token0, token1, dex, FEE, tick, DEEP]);
    await chain.write(dex, artifact("MockDexFactory").abi, "setPool", [token, usdc, FEE, address]);
    return { address, token, fee: FEE, tickSpacing: 60, stableIsToken1 };
  }

  rising = await newPool("RISE", true);
  falling = await newPool("FALL", false);
  fresh = await newPool("NEW", true);
  // Position boundaries within 2% of each price: on spaced ticks, some thinning the band.
  await chain.write(rising.address, poolAbi, "setTickNet", [-276_300, -5n * 10n ** 18n]);
  await chain.write(rising.address, poolAbi, "setTickNet", [-276_420, 2n * 10n ** 18n]);
  await chain.write(falling.address, poolAbi, "setTickNet", [276_240, 4n * 10n ** 18n]);
  await chain.write(falling.address, poolAbi, "setTickNet", [276_360, 3n * 10n ** 18n]);

  for (const p of [rising, falling]) {
    await chain.write(factory, marketFactoryAbi, "registerPool", [p.address, 0]);
  }
  await chain.increaseTime(23 * 3600);
  await chain.write(rising.address, poolAbi, "setLiquidity", [4n * 10n ** 19n]);
  await chain.write(falling.address, poolAbi, "setLiquidity", [10n ** 19n]);
  await chain.increaseTime(3600 + 60);
}, 120_000);

afterAll(() => chain?.stop());

describe("the depth check worked out in the app, against the factory's own", () => {
  it("gives exactly the factory's preview, with the band and the liquidity since registration", async () => {
    // The same pools, read as if their watch period were still running: the app works the depth
    // out itself, at the block the factory's preview answers for.
    const stillWatching = { ...guarded, minPoolAge: 10n ** 9n, minMoveCost: 0n };
    const read = await readLaunchablePools(
      chain.publicClient,
      factory,
      [rising, falling],
      stillWatching,
    );
    expect(read.pools).toHaveLength(2);
    for (const pool of read.pools) {
      expect(pool.depthSource).toBe("computed");
      const [cost, cap] = await chain.read<readonly [bigint, bigint]>(
        factory,
        marketFactoryAbi,
        "preview",
        [pool.pool, GUARDED],
      );
      expect(pool.moveCost).toBe(cost);
      expect(pool.guardedCap).toBe(cap);
      expect(cost).toBeGreaterThan(0n);
    }
  });

  it("takes the factory's preview once the Guarded watch period has passed", async () => {
    const read = await readLaunchablePools(
      chain.publicClient,
      factory,
      [rising, falling, fresh],
      guarded,
    );
    const byPool = new Map(read.pools.map((p) => [p.pool, p]));
    for (const listed of [rising, falling]) {
      const pool = byPool.get(listed.address)!;
      expect(pool.stage.kind).toBe("ready");
      expect(pool.depthSource).toBe("factory");
      const [cost] = await chain.read<readonly [bigint, bigint]>(
        factory,
        marketFactoryAbi,
        "preview",
        [listed.address, GUARDED],
      );
      expect(pool.moveCost).toBe(cost);
    }
    const unregistered = byPool.get(fresh.address)!;
    expect(unregistered).toMatchObject({ stage: { kind: "unregistered" }, symbol: "NEW" });
    // About 1 per token, from the pool's 30-minute average.
    expect(unregistered.twapPrice).toBeGreaterThan((WAD * 99n) / 100n);
    expect(unregistered.twapPrice).toBeLessThan((WAD * 101n) / 100n);
    expect(unregistered.history).toHaveLength(24);
  });

  it("drops a pool once a market launches on it", async () => {
    await chain.write(factory, marketFactoryAbi, "registerPool", [fresh.address, 0]);
    const before = await readLaunchablePools(chain.publicClient, factory, [fresh], guarded);
    expect(before.pools[0]!.stage.kind).toBe("watching");
    await chain.increaseTime(24 * 3600 + 60);
    const usdc = await chain.read<Address>(factory, marketFactoryAbi, "usdc");
    await chain.write(usdc, artifact("TestUSDC").abi, "claim");
    await chain.write(usdc, artifact("TestUSDC").abi, "approve", [
      factory,
      guarded.minCreatorStake,
    ]);
    await chain.write(factory, marketFactoryAbi, "createMarket", [
      fresh.address,
      GUARDED,
      guarded.minCreatorStake,
    ]);
    const after = await readLaunchablePools(chain.publicClient, factory, [fresh], guarded);
    expect(after.pools).toEqual([]);
  });
});
