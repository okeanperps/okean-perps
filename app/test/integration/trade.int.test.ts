import { maxUint256 } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testUsdcAbi } from "@/generated/abis";
import { readAccountIn } from "@/lib/account";
import { findPools, readTierReadiness } from "@/lib/launch";
import { listMarkets } from "@/lib/markets";
import {
  expectedFill,
  limitPrice,
  positionAfter,
  readTierParams,
  readTradeMarket,
} from "@/lib/trade";
import { liquidationPriceFor, marketAbi, previewTrade } from "@/lib/tx";
import { USDC, WAD } from "../fixtures";
import { startChain, type LocalChain, type Signer } from "./anvil";
import { launchTwoMarkets, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;
let trader: Signer;

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
  trader = await chain.newSigner();
  await trader.write(launched.usdc, testUsdcAbi, "claim");
  await trader.write(launched.usdc, testUsdcAbi, "approve", [launched.guardedMarket, maxUint256]);
}, 120_000);

afterAll(() => chain?.stop());

describe("the trade page's figures against the real market", () => {
  it("reads the views and tier presets the page shows", async () => {
    const m = (await readTradeMarket(
      chain.publicClient,
      launched.factory,
      launched.guardedMarket,
    ))!;
    const tiers = await readTierParams(chain.publicClient, launched.factory);
    expect(m.params).toEqual(tiers.guarded);
    expect(m.priceStatus).toBe("live");
    expect(m.fundingRate).toBe(0n);
    expect(m.maxLeverageBps.long).toBe(tiers.guarded.maxLeverage * 10_000n);
    expect(m.moveCapBps).toBe(tiers.guarded.moveCapBps);
  });

  it("books a trade the way the page predicts it, liquidation price included", async () => {
    const market = launched.guardedMarket;
    const me = trader.account.address;
    await trader.write(market, marketAbi, "depositMargin", [200n * USDC]);
    const m = (await readTradeMarket(chain.publicClient, launched.factory, market))!;
    // 300 tokens at about 1 USDC on 200 USDC: leveraged, within the crowded-side limit.
    const delta = 300n * WAD;
    const limit = limitPrice(true, expectedFill(true, m.price, m.reference), 100n);

    const sim = await previewTrade(chain.publicClient, market, me, delta, limit);
    const before = { size: 0n, entryPrice: 0n, margin: 200n * USDC, pendingFunding: 0n };
    const predicted = positionAfter(before, delta, {
      ...sim,
      fees: sim.tradingFee + sim.skewFee,
    });
    const predictedLiq = await liquidationPriceFor(
      chain.publicClient,
      market,
      predicted.size,
      predicted.entryPrice,
      predicted.margin,
    );

    await trader.write(market, marketAbi, "trade", [delta, limit]);
    const held = (await readAccountIn(chain.publicClient, me, m.info)).position!;
    expect(held.size).toBe(predicted.size);
    expect(held.entryPrice).toBe(predicted.entryPrice);
    expect(held.margin).toBe(predicted.margin);
    expect(predictedLiq).not.toBeNull();
    expect(held.liquidationPrice).toBe(predictedLiq);
    expect(held.liquidationPrice!).toBeLessThan(m.price);
  });
});

describe("the launch page's reads against the real factory", () => {
  it("finds a launched pool with its market, and checks each tier with the factory", async () => {
    const [entry] = await listMarkets(chain.publicClient, launched.factory);
    if (!entry?.ok) throw new Error("market not readable");
    const pools = await findPools(chain.publicClient, launched.factory, entry.info.token);
    const pool = pools.find((p) => p.address === entry.info.pool)!;
    expect(pool.market).toBe(entry.info.address);
    expect(pool.registeredAt).not.toBeNull();

    const tiers = await readTierParams(chain.publicClient, launched.factory);
    const readiness = await readTierReadiness(
      chain.publicClient,
      launched.factory,
      pool.address,
      pool.registeredAt!,
      tiers,
    );
    expect(readiness.map((r) => r.tier)).toEqual(["guarded", "standard"]);
    for (const r of readiness) {
      expect(r.readyAt).toBe(pool.registeredAt! + tiers[r.tier].minPoolAge);
      expect(r.reason === null || r.reason.length > 0).toBe(true);
    }
  });
});
