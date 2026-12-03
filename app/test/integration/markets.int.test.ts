import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMarkets } from "@/lib/markets";
import { USDC, WAD } from "../fixtures";
import { startChain, type LocalChain } from "./anvil";
import { launchTwoMarkets, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
}, 120_000);

afterAll(() => chain?.stop());

describe("readMarkets against the real contracts", () => {
  it("lists both markets newest first with their tiers, prices and capital", async () => {
    const rows = await readMarkets(chain.publicClient, launched.factory);
    expect(rows.map((r) => r.address)).toEqual([launched.standardMarket, launched.guardedMarket]);

    const [standard, guarded] = rows;
    if (!standard?.ok || !guarded?.ok) throw new Error("both markets should be readable");

    expect(standard).toMatchObject({
      tier: "standard",
      symbol: "STD",
      active: true,
      priceStatus: "live",
      vaultSize: 5_000n * USDC,
      longOpenInterest: 0n,
      shortOpenInterest: 0n,
      skewSide: null,
    });
    expect(guarded).toMatchObject({
      tier: "guarded",
      symbol: "GRD",
      active: true,
      priceStatus: "live",
      vaultSize: 2_000n * USDC,
    });
    for (const row of [standard, guarded]) {
      expect(row.price).toBeGreaterThan((WAD * 99n) / 100n);
      expect(row.price).toBeLessThan((WAD * 101n) / 100n);
      expect(row.openInterestCap).toBeGreaterThan(0n);
      expect(row.skewCap).toBeGreaterThan(0n);
    }
  });
});
