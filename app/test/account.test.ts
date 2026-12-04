import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { readAccount } from "@/lib/account";
import { randomAddress, USDC, WAD } from "./fixtures";

interface Holding {
  size?: bigint;
  margin?: bigint;
  shares?: bigint;
  requestShares?: bigint;
  availableAt?: bigint;
  windDownOpensAt?: bigint;
  broken?: boolean;
}

/** A factory whose markets hold `holdings` for one account; every other read has a fixed answer. */
function fakeChain(holdings: Holding[]) {
  const factory = randomAddress();
  const markets = holdings.map((h) => ({
    ...h,
    address: randomAddress(),
    adapter: randomAddress(),
  }));
  const readContract = async ({
    address,
    functionName,
    args = [],
  }: {
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown> => {
    if (address === factory) {
      if (functionName === "marketCount") return BigInt(markets.length);
      if (functionName === "marketAt") return markets[Number(args[0])]!.address;
      if (functionName === "info") {
        const m = markets.find((x) => x.address === args[0])!;
        return {
          pool: randomAddress(),
          token: randomAddress(),
          adapter: m.adapter,
          tier: 0,
          creator: randomAddress(),
          maxOpenInterest: 0n,
          createdAt: 1n,
        };
      }
    }
    const m = markets.find((x) => x.address === address);
    if (m) {
      if (m.broken) throw new Error("execution reverted");
      const reads: Record<string, unknown> = {
        positions: [m.size ?? 0n, WAD, 0n],
        margin: m.margin ?? 0n,
        sharesOf: m.shares ?? 0n,
        withdrawalRequest: [m.requestShares ?? 0n, m.availableAt ?? 0n],
        equity: 450n * USDC,
        maintenanceMargin: 100n * USDC,
        withdrawable: 200n * USDC,
        pendingFunding: -3n * USDC,
        isLiquidatable: false,
        liquidationPrice: [true, WAD / 2n],
        navForWithdrawal: 3_000n * USDC,
        totalShares: 3_000n * USDC,
        WITHDRAWAL_WINDOW: 48n * 3600n,
        closeExpiredOpensAt: m.windDownOpensAt ?? 0n,
      };
      if (functionName in reads) return reads[functionName];
    }
    const adapter = markets.find((x) => x.adapter === address);
    if (adapter && functionName === "lastPrice") return 2n * WAD;
    if (adapter && functionName === "status") return 1;
    if (functionName === "symbol") return "TKN";
    throw new Error(`unexpected call ${functionName}`);
  };
  return {
    factory,
    markets,
    client: { readContract } as unknown as PublicClient,
  };
}

describe("readAccount", () => {
  it("returns only markets the account holds something in", async () => {
    const { client, factory, markets } = fakeChain([
      {},
      { size: -5n * WAD, margin: 500n * USDC },
      { margin: 20n * USDC },
    ]);
    const state = await readAccount(client, factory, randomAddress());
    expect(state.unreadable).toEqual([]);
    expect(state.liquidity).toEqual([]);
    // Newest market first.
    expect(state.positions.map((p) => p.market.address)).toEqual([
      markets[2]!.address,
      markets[1]!.address,
    ]);
    expect(state.positions[1]).toMatchObject({
      size: -5n * WAD,
      margin: 500n * USDC,
      equity: 450n * USDC,
      withdrawable: 200n * USDC,
      pendingFunding: -3n * USDC,
      liquidationPrice: WAD / 2n,
      markPrice: 2n * WAD,
      priceStatus: "closeOnly",
    });
  });

  it("shows shares written off as zero, without the request left for them", async () => {
    const { client, factory } = fakeChain([
      { shares: 0n, requestShares: 100n * USDC, availableAt: 1_000n },
    ]);
    const state = await readAccount(client, factory, randomAddress());
    expect(state.liquidity[0]).toMatchObject({
      shares: 0n,
      value: 0n,
      request: null,
      writtenOff: true,
    });
  });

  it("marks a position in a market that is winding down", async () => {
    const { client, factory } = fakeChain([
      { size: 5n * WAD, margin: 500n * USDC, windDownOpensAt: 1_900_000_000n },
      { size: 5n * WAD, margin: 500n * USDC },
    ]);
    const state = await readAccount(client, factory, randomAddress());
    expect(state.positions.map((p) => p.windDownOpensAt)).toEqual([null, 1_900_000_000n]);
  });

  it("values vault shares at the withdrawal price and dates the request window", async () => {
    const { client, factory } = fakeChain([
      { shares: 300n * USDC, requestShares: 100n * USDC, availableAt: 1_000n },
    ]);
    const state = await readAccount(client, factory, randomAddress());
    expect(state.positions).toEqual([]);
    expect(state.liquidity[0]).toMatchObject({
      shares: 300n * USDC,
      value: 300n * USDC,
      request: { shares: 100n * USDC, availableAt: 1_000n, closesAt: 1_000n + 48n * 3600n },
    });
  });

  it("lists a market it cannot read instead of failing", async () => {
    const { client, factory, markets } = fakeChain([{ margin: 1n }, { broken: true }]);
    const state = await readAccount(client, factory, randomAddress());
    expect(state.unreadable).toEqual([markets[1]!.address]);
    expect(state.positions).toHaveLength(1);
  });
});
