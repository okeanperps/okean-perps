import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { arrangeMarkets, joinIndexed, replacedCount } from "@/lib/marketView";
import { capUseBps, notionalUsdc, readMarkets } from "@/lib/markets";
import { indexedMarket, marketRow, randomAddress, USDC, WAD } from "./fixtures";

interface FakeMarket {
  address: Address;
  pool: Address;
  token: Address;
  adapter: Address;
  tier: number;
  current: boolean;
  symbol: string | (() => never);
  backing: bigint | (() => never);
  longSize: bigint;
  shortSize: bigint;
  price: bigint;
  status: number;
  windDownOpensAt?: bigint;
}

function fakeMarket(overrides: Partial<FakeMarket> = {}): FakeMarket {
  return {
    address: randomAddress(),
    pool: randomAddress(),
    token: randomAddress(),
    adapter: randomAddress(),
    tier: 0,
    current: true,
    symbol: "TKN",
    backing: 2_000n * USDC,
    longSize: 0n,
    shortSize: 0n,
    price: WAD,
    status: 0,
    ...overrides,
  };
}

/** Answers the calls readMarkets makes, from a list of markets in factory order. */
function fakeClient(factory: Address, markets: FakeMarket[], chainId = 99801) {
  const value = <T>(v: T | (() => never)): T =>
    typeof v === "function" ? (v as () => never)() : v;
  const readContract = async ({
    address,
    functionName,
    args = [],
  }: {
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }) => {
    if (address === factory) {
      switch (functionName) {
        case "marketCount":
          return BigInt(markets.length);
        case "marketAt":
          return markets[Number(args[0])]!.address;
        case "info": {
          const m = markets.find((x) => x.address === args[0])!;
          return {
            pool: m.pool,
            token: m.token,
            adapter: m.adapter,
            tier: m.tier,
            creator: randomAddress(),
            maxOpenInterest: 0n,
            createdAt: 1_800_000_000n,
          };
        }
        case "marketOf": {
          const m = markets.find((x) => x.pool === args[0])!;
          return m.current ? m.address : randomAddress();
        }
      }
    }
    const byMarket = markets.find((x) => x.address === address);
    if (byMarket) {
      const reads: Record<string, () => bigint> = {
        longSize: () => byMarket.longSize,
        shortSize: () => byMarket.shortSize,
        backing: () => value(byMarket.backing),
        insurance: () => 15n * USDC,
        openInterestCap: () => 4_000n * USDC,
        skewCap: () => 1_000n * USDC,
        closeExpiredOpensAt: () => byMarket.windDownOpensAt ?? 0n,
      };
      return reads[functionName]!();
    }
    const byAdapter = markets.find((x) => x.adapter === address);
    if (byAdapter) {
      if (functionName === "lastPrice") return byAdapter.price;
      if (functionName === "status") return byAdapter.status;
      if (functionName === "lastUpdatedAt") return 1_800_000_100n;
    }
    const byToken = markets.find((x) => x.token === address);
    if (byToken && functionName === "symbol") return value(byToken.symbol);
    throw new Error(`unexpected call ${functionName} on ${address}`);
  };
  return { readContract, chain: { id: chainId } } as unknown as PublicClient;
}

describe("readMarkets", () => {
  it("reads every market newest first, with open interest at the last price", async () => {
    const factory = randomAddress();
    const older = fakeMarket({ longSize: 1_000n * WAD, shortSize: 400n * WAD, price: 2n * WAD });
    const newer = fakeMarket({ tier: 1, status: 1, shortSize: 50n * WAD });
    const rows = await readMarkets(fakeClient(factory, [older, newer]), factory);

    expect(rows.map((r) => r.address)).toEqual([newer.address, older.address]);
    const [n, o] = rows;
    if (!n?.ok || !o?.ok) throw new Error("rows should be readable");
    expect(n).toMatchObject({
      index: 1,
      tier: "standard",
      priceStatus: "closeOnly",
      skewSide: "short",
    });
    expect(o).toMatchObject({
      index: 0,
      tier: "guarded",
      priceStatus: "live",
      symbol: "TKN",
      active: true,
      longOpenInterest: 2_000n * USDC,
      shortOpenInterest: 800n * USDC,
      skewNotional: 1_200n * USDC,
      skewSide: "long",
      vaultSize: 2_000n * USDC,
    });
  });

  it("keeps the other markets when one cannot be read", async () => {
    const factory = randomAddress();
    const broken = fakeMarket({
      backing: () => {
        throw new Error("execution reverted");
      },
    });
    const fine = fakeMarket();
    const rows = await readMarkets(fakeClient(factory, [fine, broken]), factory);
    expect(rows[0]).toEqual({ ok: false, address: broken.address, index: 1 });
    expect(rows[1]?.ok).toBe(true);
  });

  it("shows a token without a symbol and marks a replaced market", async () => {
    const factory = randomAddress();
    const market = fakeMarket({
      current: false,
      symbol: () => {
        throw new Error("no symbol");
      },
    });
    const [row] = await readMarkets(fakeClient(factory, [market]), factory);
    expect(row).toMatchObject({ ok: true, symbol: null, active: false });
  });

  it("reads when a winding-down market's positions can be closed by anyone", async () => {
    const factory = randomAddress();
    const winding = fakeMarket({ windDownOpensAt: 1_900_000_000n });
    const rows = await readMarkets(fakeClient(factory, [fakeMarket(), winding]), factory);
    expect(rows.map((r) => (r.ok ? r.windDownOpensAt : "unread"))).toEqual([1_900_000_000n, null]);
  });

  // The demo networks share factory and market addresses; their pools differ.
  it("reads each chain's own launch details for the same factory and market address", async () => {
    const factory = randomAddress();
    const address = randomAddress();
    const onOne = fakeMarket({ address, symbol: "ONE" });
    const onTwo = fakeMarket({ address, symbol: "TWO" });
    const [one] = await readMarkets(fakeClient(factory, [onOne], 99801), factory);
    const [two] = await readMarkets(fakeClient(factory, [onTwo], 46630), factory);
    expect(one).toMatchObject({ ok: true, pool: onOne.pool, symbol: "ONE", active: true });
    expect(two).toMatchObject({ ok: true, pool: onTwo.pool, symbol: "TWO", active: true });
  });

  it("returns nothing for a factory with no markets", async () => {
    const factory = randomAddress();
    expect(await readMarkets(fakeClient(factory, []), factory)).toEqual([]);
  });
});

describe("market figures", () => {
  it("converts size at a price to USDC, rounding down", () => {
    expect(notionalUsdc(3n * WAD, WAD / 2n)).toBe(1_500_000n);
    expect(notionalUsdc(1n, 1n)).toBe(0n);
  });

  it("measures cap use by the larger side", () => {
    expect(capUseBps(marketRow())).toBe(2_500n);
    expect(capUseBps(marketRow({ shortOpenInterest: 3_000n * USDC }))).toBe(7_500n);
    expect(capUseBps(marketRow({ openInterestCap: 0n }))).toBeNull();
  });
});

describe("arrangeMarkets", () => {
  const big = marketRow({ index: 0, longOpenInterest: 9_000n * USDC });
  const small = marketRow({ index: 1, longOpenInterest: 10n * USDC });
  const replaced = marketRow({ index: 2, active: false, longOpenInterest: 50_000n * USDC });
  const broken = { ok: false as const, address: randomAddress(), index: 3 };
  const rows = [big, small, replaced, broken];

  it("hides replaced markets unless asked and puts unreadable rows last", () => {
    const views = joinIndexed(rows, undefined);
    expect(arrangeMarkets(views, "openInterest", false).map((v) => v.row.index)).toEqual([0, 1, 3]);
    expect(arrangeMarkets(views, "openInterest", true).map((v) => v.row.index)).toEqual([
      2, 0, 1, 3,
    ]);
    expect(replacedCount(views)).toBe(1);
  });

  it("sorts newest first", () => {
    const views = joinIndexed(rows, undefined);
    expect(arrangeMarkets(views, "newest", true).map((v) => v.row.index)).toEqual([3, 2, 1, 0]);
  });

  it("sorts by indexed volume, with markets the indexer lacks last", () => {
    const byAddress = new Map([
      [small.address.toLowerCase(), indexedMarket(small, { volume24h: "900000000" })],
      [big.address.toLowerCase(), indexedMarket(big, { volume24h: "1000000" })],
    ]);
    const views = joinIndexed(rows, byAddress);
    expect(views[1]?.indexed?.stats?.volume24h).toBe("900000000");
    expect(arrangeMarkets(views, "volume", false).map((v) => v.row.index)).toEqual([1, 0, 3]);
  });
});
