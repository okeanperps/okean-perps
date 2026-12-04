import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { readPriceUpdates } from "@/lib/priceLog";
import { LAUNCHES_SCANNED, readLauncher } from "@/lib/testTokens";
import { randomAddress, USDC, WAD } from "./fixtures";

describe("readLauncher", () => {
  it("finds the account's launches among the latest, newest first", async () => {
    const me = randomAddress();
    const total = LAUNCHES_SCANNED + 5;
    const launches = Array.from({ length: total }, (_, i) => ({
      token: randomAddress(),
      pool: randomAddress(),
      creator: i === 2 || i === total - 1 || i === total - 3 ? me : randomAddress(),
    }));
    const readContract = async ({
      functionName,
      args = [],
    }: {
      functionName: string;
      args?: readonly unknown[];
    }): Promise<unknown> => {
      if (functionName === "LAUNCH_USDC") return 21_000n * USDC;
      if (functionName === "TOKEN_SUPPLY") return 1_000_000n * WAD;
      if (functionName === "launchCount") return BigInt(total);
      if (functionName === "launchAt") return launches[Number(args[0])];
      throw new Error(`unexpected call ${functionName}`);
    };
    const state = await readLauncher(
      { readContract } as unknown as PublicClient,
      randomAddress(),
      me,
    );
    expect(state.count).toBe(total);
    // Launch 2 is older than the latest scanned, so it is left out.
    expect(state.mine.map((l) => l.index)).toEqual([total - 1, total - 3]);
    expect(state.mine[0]!.pool).toBe(launches[total - 1]!.pool);
  });
});

describe("readPriceUpdates", () => {
  it("reads the latest blocks in chunks and keeps one point per second, oldest first", async () => {
    const ranges: [bigint, bigint][] = [];
    const getContractEvents = async ({
      fromBlock,
      toBlock,
    }: {
      fromBlock: bigint;
      toBlock: bigint;
    }) => {
      ranges.push([fromBlock, toBlock]);
      if (toBlock !== 4_999n) return [];
      return [
        { args: { priceTime: 20n, acceptedPrice: 2n * WAD } },
        { args: { priceTime: 10n, acceptedPrice: WAD } },
        { args: { priceTime: 20n, acceptedPrice: 3n * WAD } },
      ];
    };
    const client = {
      getBlockNumber: async () => 4_999n,
      getContractEvents,
    } as unknown as PublicClient;
    const points = await readPriceUpdates(client, randomAddress() as Address);
    expect(ranges).toEqual([
      [3_000n, 4_999n],
      [1_000n, 2_999n],
      [0n, 999n],
    ]);
    expect(points).toEqual([
      { time: 10, price: WAD },
      { time: 20, price: 3n * WAD },
    ]);
  });
});
