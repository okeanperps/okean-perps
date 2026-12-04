import {
  BaseError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";
import { marketFactoryAbi } from "@/generated/abis";
import { findPools, formatFee, readTierReadiness } from "@/lib/launch";
import type { TierParams } from "@/lib/trade";
import { randomAddress, USDC } from "./fixtures";

function params(overrides: Partial<TierParams> = {}): TierParams {
  return {
    maxLeverage: 3n,
    maintenanceMarginBps: 1667n,
    skewCapRatioBps: 5000n,
    maxFundingBpsPerHour: 10n,
    maxSkewFeeBps: 50n,
    minCreatorStake: 2000n * USDC,
    liquidationTargetBps: 2500n,
    minPoolAge: 86_400n,
    minMoveCost: 10_000n * USDC,
    openInterestShareBps: 2500n,
    moveCapBps: 100n,
    ...overrides,
  };
}

/** A revert as viem reports it when a read fails with a factory error. */
function reverted(errorName: "PoolTooYoung", args: readonly [bigint]) {
  const data = encodeErrorResult({ abi: marketFactoryAbi, errorName, args });
  const cause = new ContractFunctionRevertedError({
    abi: marketFactoryAbi,
    data,
    functionName: "preview",
  });
  return new BaseError("reverted", { cause });
}

describe("findPools", () => {
  it("lists the token's USDC pools with their depth, registration and market", async () => {
    const factory = randomAddress();
    const dex = randomAddress();
    const usdc = randomAddress();
    const fine = randomAddress();
    const fresh = randomAddress();
    const registered = randomAddress();
    const market = randomAddress();
    const byFee: Record<number, Address> = {
      100: fine,
      500: zeroAddress,
      3000: fresh,
      10000: registered,
    };
    const readContract = async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }): Promise<unknown> => {
      if (address === factory && functionName === "dexFactory") return dex;
      if (address === factory && functionName === "usdc") return usdc;
      if (address === dex && functionName === "getPool") return byFee[Number(args[2])];
      if (address === usdc && functionName === "balanceOf") return 21_000n * USDC;
      if (functionName === "registration") {
        return { registeredAt: args[0] === registered ? 1_000n : 0n, token: randomAddress() };
      }
      if (functionName === "marketOf") return args[0] === registered ? market : zeroAddress;
      throw new Error(`unexpected call ${functionName}`);
    };
    const pools = await findPools(
      { readContract } as unknown as PublicClient,
      factory,
      randomAddress(),
    );
    expect(pools.map((p) => [p.fee, p.tooFine, p.registeredAt, p.market])).toEqual([
      [100, true, null, null],
      [3000, false, null, null],
      [10000, false, 1_000n, market],
    ]);
    expect(pools[1]!.usdcBalance).toBe(21_000n * USDC);
  });
});

describe("readTierReadiness", () => {
  it("marks a tier ready, too shallow, or still in its watch period with the factory's reason", async () => {
    const tiers = {
      guarded: params(),
      standard: params({ minPoolAge: 7n * 86_400n, minMoveCost: 50_000n * USDC }),
    };
    const readContract = async ({ args = [] }: { args?: readonly unknown[] }) => {
      if (args[1] === 1) throw reverted("PoolTooYoung", [1_000n + 7n * 86_400n]);
      return [20_000n * USDC, 5_000n * USDC] as const;
    };
    const client = { readContract } as unknown as PublicClient;
    const [guarded, standard] = await readTierReadiness(
      client,
      randomAddress(),
      randomAddress(),
      1_000n,
      tiers,
    );
    expect(guarded).toEqual({
      tier: "guarded",
      readyAt: 1_000n + 86_400n,
      moveCost: 20_000n * USDC,
      maxOpenInterest: 5_000n * USDC,
      reason: null,
    });
    expect(standard!.reason).toBe("This tier opens for this pool at 1970-01-08 00:16 UTC.");

    const shallow = await readTierReadiness(client, randomAddress(), randomAddress(), 1_000n, {
      guarded: params({ minMoveCost: 30_000n * USDC }),
      standard: tiers.standard,
    });
    expect(shallow[0]!.reason).toMatch(/not deep enough/);
  });

  it("names fee levels as percentages", () => {
    expect(formatFee(3000)).toBe("0.30%");
    expect(formatFee(100)).toBe("0.01%");
  });
});
