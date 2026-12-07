import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress, type Address } from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  BALANCE_GROUP,
  BUILD_CHAIN_IDS,
  CHAINS,
  FIRST_CHUNK,
  keepFunded,
  MIN_TICK_SPACING,
  scanPools,
} from "../scripts/launch-pools.mjs";
import { parseLaunchPools } from "@/lib/launchPoolList";
import { buildFor, NETWORKS } from "@/lib/network";
import { MIN_TICK_SPACING as CONTRACT_MIN_SPACING } from "@/lib/poolDepth";
import { randomAddress } from "./fixtures";

const STABLE = getAddress("0x5fc5360d0400a0fd4f2af552add042d716f1d168");
const DEX = randomAddress();

interface Created {
  block: bigint;
  token0: Address;
  token1: Address;
  fee: number;
  tickSpacing: number;
  pool: Address;
}

/** A fake RPC holding `created` logs that refuses ranges wider than `maxRange` blocks. */
function rpc(created: Created[], maxRange: bigint) {
  const ranges: Array<[bigint, bigint]> = [];
  const getLogs = vi.fn(
    async (q: {
      args: { token0?: Address; token1?: Address };
      fromBlock: bigint;
      toBlock: bigint;
    }) => {
      if (q.toBlock - q.fromBlock + 1n > maxRange) throw new Error("range too wide");
      ranges.push([q.fromBlock, q.toBlock]);
      return created
        .filter((c) => c.block >= q.fromBlock && c.block <= q.toBlock)
        .filter((c) => (q.args.token0 ? c.token0 === q.args.token0 : c.token1 === q.args.token1))
        .map((c) => ({
          args: {
            token0: c.token0,
            token1: c.token1,
            fee: c.fee,
            tickSpacing: c.tickSpacing,
            pool: c.pool,
          },
        }));
    },
  );
  return { getLogs, ranges };
}

function created(block: bigint, stableIsToken1: boolean, tickSpacing = 60): Created {
  const token = randomAddress();
  return {
    block,
    token0: stableIsToken1 ? token : STABLE,
    token1: stableIsToken1 ? STABLE : token,
    fee: 3000,
    tickSpacing,
    pool: randomAddress(),
  };
}

describe("the build-time pool scan", () => {
  it("finds the stablecoin's pools on either side, with their token, fee and spacing", async () => {
    const asToken1 = created(5n, true);
    const asToken0 = created(12_000_000n, false);
    const { getLogs } = rpc([asToken1, asToken0], FIRST_CHUNK);
    const pools = await scanPools({ getLogs, dex: DEX, stable: STABLE, toBlock: 20_000_000n });
    expect(pools).toHaveLength(2);
    expect(pools).toContainEqual({
      address: asToken1.pool,
      token: asToken1.token0,
      fee: 3000,
      tickSpacing: 60,
      stableIsToken1: true,
    });
    expect(pools).toContainEqual({
      address: asToken0.pool,
      token: asToken0.token1,
      fee: 3000,
      tickSpacing: 60,
      stableIsToken1: false,
    });
    const sorted = [...pools].sort((a, b) =>
      a.address.toLowerCase().localeCompare(b.address.toLowerCase()),
    );
    expect(pools).toEqual(sorted);
  });

  it("reads every block from 0 in chunks, halving a range the RPC refuses", async () => {
    const late = created(9_999_999n, true);
    const { getLogs, ranges } = rpc([late], 1_000_000n);
    const pools = await scanPools({ getLogs, dex: DEX, stable: STABLE, toBlock: 9_999_999n });
    expect(pools.map((p) => p.address)).toEqual([late.pool]);
    // Covered without gaps or overlaps, in ranges the RPC accepts.
    const covered = [...new Set(ranges.map(([a, b]) => `${a}-${b}`))]
      .map((r) => r.split("-").map(BigInt) as [bigint, bigint])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1));
    expect(covered[0]![0]).toBe(0n);
    expect(covered.at(-1)![1]).toBe(9_999_999n);
    for (let i = 1; i < covered.length; i++) expect(covered[i]![0]).toBe(covered[i - 1]![1] + 1n);
    for (const [a, b] of covered) expect(b - a + 1n).toBeLessThanOrEqual(1_000_000n);
  });

  it("gives up when even a small range is refused", async () => {
    const getLogs = vi.fn(async () => {
      throw new Error("down");
    });
    await expect(scanPools({ getLogs, dex: DEX, stable: STABLE, toBlock: 10n })).rejects.toThrow(
      "down",
    );
  });

  it("leaves out pools whose tick spacing the market factory refuses", async () => {
    const fine = created(1n, true, CONTRACT_MIN_SPACING);
    const tooFine = created(2n, true, CONTRACT_MIN_SPACING - 9);
    const { getLogs } = rpc([fine, tooFine], FIRST_CHUNK);
    const pools = await scanPools({ getLogs, dex: DEX, stable: STABLE, toBlock: 10n });
    expect(pools.map((p) => p.address)).toEqual([fine.pool]);
    expect(MIN_TICK_SPACING).toBe(CONTRACT_MIN_SPACING);
  });

  it("keeps the pools holding enough of the stablecoin, a group of reads at a time", async () => {
    const pools = Array.from({ length: BALANCE_GROUP + 3 }, (_, i) => ({
      address: randomAddress(),
      token: randomAddress(),
      fee: 3000,
      tickSpacing: 60,
      stableIsToken1: true,
      balance: BigInt(i),
    }));
    const groups: number[] = [];
    const kept = await keepFunded({
      pools,
      minimum: BigInt(BALANCE_GROUP),
      balancesOf: async (addresses: Address[]) => {
        groups.push(addresses.length);
        return addresses.map((a) => pools.find((p) => p.address === a)!.balance);
      },
    });
    expect(groups).toEqual([BALANCE_GROUP, 3]);
    expect(kept.map((p) => p.balance)).toEqual([
      BigInt(BALANCE_GROUP),
      BigInt(BALANCE_GROUP + 1),
      BigInt(BALANCE_GROUP + 2),
    ]);
  });

  it("uses each chain's own RPC variable and default, as the app does", () => {
    const envSource = readFileSync(resolve(import.meta.dirname, "../src/lib/env.ts"), "utf8");
    // The demo networks have no pool list: their markets are listed by the Markets page alone.
    for (const network of Object.values(NETWORKS).filter((n) => !n.IS_DEMO)) {
      const chain = CHAINS[network.CHAIN_ID as keyof typeof CHAINS];
      expect(chain.rpc).toBe(network.DEFAULT_RPC_URL);
      expect(envSource).toContain(`variable: "${chain.variable}"`);
    }
    for (const build of ["testnet", "mainnet"] as const) {
      const ids = buildFor(build).NETWORK_KEYS.map((k) => NETWORKS[k].CHAIN_ID);
      expect([...BUILD_CHAIN_IDS[build]].sort()).toEqual([...ids].sort());
    }
  });
});

describe("the pool list the app reads", () => {
  const entry = {
    stablecoin: STABLE,
    stablecoinSymbol: "USDG",
    dexFactory: DEX,
    toBlock: 100,
    found: 3,
    minBalance: "5000000000",
    pools: [
      {
        address: randomAddress().toLowerCase(),
        token: randomAddress(),
        fee: 3000,
        tickSpacing: 60,
        stableIsToken1: true,
      },
    ],
  };

  it("is keyed by chain ID, with checksummed addresses", () => {
    const lists = parseLaunchPools(JSON.stringify({ 4663: entry }));
    expect(lists[4663]!.pools[0]!.address).toBe(getAddress(entry.pools[0]!.address));
    expect(lists[99901]).toBeUndefined();
    expect(parseLaunchPools("")).toEqual({});
  });

  it("refuses a file that is not the scan's", () => {
    const bad = { ...entry, pools: [{ ...entry.pools[0], address: "0x1234" }] };
    expect(() => parseLaunchPools(JSON.stringify({ 4663: bad }))).toThrow();
    expect(() => parseLaunchPools(JSON.stringify({ robinhood: entry }))).toThrow();
  });
});
