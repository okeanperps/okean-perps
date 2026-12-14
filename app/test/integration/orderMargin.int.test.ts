import { maxUint256, type Address } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testUsdcAbi } from "@/generated/abis";
import { notionalUsdc } from "@/lib/markets";
import {
  expectedFill,
  limitPrice,
  marginFor,
  marginRule,
  marginToAdd,
  readTradeMarket,
  tradingFeeFor,
} from "@/lib/trade";
import { checkTrade, marketAbi, previewTrade } from "@/lib/tx";
import { WAD } from "../fixtures";
import { startChain, type LocalChain } from "./anvil";
import { launchTwoMarkets, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
}, 120_000);

afterAll(() => chain?.stop());

/**
 * What the order form does at the side's maximum leverage for a fresh account: asks the market,
 * adds the margin it suggests, then the trade itself is simulated as the wallet would send it.
 */
async function atMaxLeverage(market: Address, buy: boolean, tokens: bigint) {
  const trader = await chain.newSigner();
  const me = trader.account.address;
  await trader.write(launched.usdc, testUsdcAbi, "claim");
  await trader.write(launched.usdc, testUsdcAbi, "approve", [market, maxUint256]);

  const m = (await readTradeMarket(chain.publicClient, launched.factory, market))!;
  const delta = buy ? tokens : -tokens;
  const fill = expectedFill(buy, m.price, m.reference);
  const limit = limitPrice(buy, fill, 100n);
  const leverage = buy ? m.maxLeverageBps.long : m.maxLeverageBps.short;
  const valuedAt = fill > m.price ? fill : m.price;
  const chosen = marginFor(notionalUsdc(tokens, valuedAt), leverage);
  const naive = chosen + tradingFeeFor(delta, fill, m.tradingFeeBps);

  const check = await checkTrade(chain.publicClient, market, me, delta, limit);
  expect(check.ok).toBe(false);
  const rule = marginRule(m, { size: 0n, entryPrice: 0n }, delta, fill);
  const margin = marginToAdd({ rule, check, chosen, margin: 0n });
  // The crowded side's leverage steps down with the trade itself, and the skew fee is on top:
  // the leverage's own figure plus the trading fee is not enough.
  if (!check.ok) expect(check.required).toBeGreaterThan(chosen);
  expect(margin).toBeGreaterThan(naive);
  // The market's own requirement, worked out the same way, matches what it reports.
  if (!check.ok) expect(rule.required).toBe(check.required);

  await trader.write(market, marketAbi, "depositMargin", [margin]);
  const result = await previewTrade(chain.publicClient, market, me, delta, limit);
  expect(result.fillPrice).toBe(fill);
}

describe("margin at the maximum leverage, against the real market", () => {
  it("lets a fresh account's long at the side's maximum leverage through", async () => {
    await atMaxLeverage(launched.guardedMarket, true, 100n * WAD);
  });

  it("lets a fresh account's short at the side's maximum leverage through", async () => {
    await atMaxLeverage(launched.standardMarket, false, 100n * WAD);
  });

  it("is refused with only the leverage's own figure and the trading fee", async () => {
    const trader = await chain.newSigner();
    const me = trader.account.address;
    const market = launched.standardMarket;
    await trader.write(launched.usdc, testUsdcAbi, "claim");
    await trader.write(launched.usdc, testUsdcAbi, "approve", [market, maxUint256]);
    const m = (await readTradeMarket(chain.publicClient, launched.factory, market))!;
    const delta = 300n * WAD;
    const fill = expectedFill(true, m.price, m.reference);
    const limit = limitPrice(true, fill, 100n);
    const valuedAt = fill > m.price ? fill : m.price;
    const naive =
      marginFor(notionalUsdc(delta, valuedAt), m.maxLeverageBps.long) +
      tradingFeeFor(delta, fill, m.tradingFeeBps);
    await trader.write(market, marketAbi, "depositMargin", [naive]);
    const check = await checkTrade(chain.publicClient, market, me, delta, limit);
    expect(check.ok).toBe(false);
    // Once the account's margin covers the fees, the market says exactly what it is short of.
    if (!check.ok) {
      expect(check.available).toBeGreaterThan(0n);
      const rule = marginRule(m, { size: 0n, entryPrice: 0n }, delta, fill);
      const more = marginToAdd({ rule, check, chosen: 0n, margin: naive });
      await trader.write(market, marketAbi, "depositMargin", [more]);
      await previewTrade(chain.publicClient, market, me, delta, limit);
    }
  });
});
