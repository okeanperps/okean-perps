import { getContractAddress, maxUint256, type Address } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { marketFactoryAbi, testUsdcAbi } from "@/generated/abis";
import { readMarkets } from "@/lib/markets";
import { randomAddress, USDC, WAD } from "../fixtures";
import { artifact, startChain, type LocalChain } from "./anvil";

const FEE = 3000;
/** About 1 USDC per token for an 18-decimal token with USDC as token1. */
const ONE_USDC_TICK = -276_324;
/** Deep enough for both tiers: about 199,000 USDC to move the price 2%. */
const DEEP = 2n * 10n ** 19n;
const GUARDED = 0;
const STANDARD = 1;

let chain: LocalChain;
let factory: Address;
let guardedMarket: Address;
let standardMarket: Address;

async function newPool(usdc: Address, dex: Address, symbol: string): Promise<Address> {
  const token = await chain.deploy("MockERC20Decimals", [symbol, symbol, 18]);
  const pool = await chain.deploy("MockLaunchPool", [token, usdc, dex, FEE, ONE_USDC_TICK, DEEP]);
  await chain.write(dex, artifact("MockDexFactory").abi, "setPool", [token, usdc, FEE, pool]);
  await chain.write(factory, marketFactoryAbi, "registerPool", [pool, 0]);
  return pool;
}

async function launch(pool: Address, tier: number, stake: bigint): Promise<Address> {
  await chain.write(factory, marketFactoryAbi, "createMarket", [pool, tier, stake]);
  return chain.read<Address>(factory, marketFactoryAbi, "marketOf", [pool]);
}

async function updatePrice(market: Address) {
  const info = await chain.read<{ adapter: Address }>(factory, marketFactoryAbi, "info", [market]);
  await chain.write(info.adapter, artifact("PoolTwapAdapter").abi, "update");
}

beforeAll(async () => {
  chain = await startChain();
  const usdc = await chain.deploy("TestUSDC");
  const dex = await chain.deploy("MockDexFactory");
  const nonce = await chain.publicClient.getTransactionCount({ address: chain.account.address });
  const predicted = getContractAddress({ from: chain.account.address, nonce: BigInt(nonce + 1) });
  const deployer = await chain.deploy("MarketDeployer", [predicted]);
  factory = await chain.deploy("MarketFactory", [usdc, randomAddress(), dex, deployer]);
  expect(factory).toBe(predicted);

  await chain.write(usdc, testUsdcAbi, "claim");
  await chain.write(usdc, testUsdcAbi, "approve", [factory, maxUint256]);

  const guardedPool = await newPool(usdc, dex, "GRD");
  const standardPool = await newPool(usdc, dex, "STD");

  await chain.increaseTime(24 * 3600 + 60);
  guardedMarket = await launch(guardedPool, GUARDED, 2_000n * USDC);
  await chain.increaseTime(6 * 24 * 3600);
  standardMarket = await launch(standardPool, STANDARD, 5_000n * USDC);

  await chain.increaseTime(60);
  await updatePrice(guardedMarket);
  await updatePrice(standardMarket);
}, 120_000);

afterAll(() => chain?.stop());

describe("readMarkets against the real contracts", () => {
  it("lists both markets newest first with their tiers, prices and capital", async () => {
    const rows = await readMarkets(chain.publicClient, factory);
    expect(rows.map((r) => r.address)).toEqual([standardMarket, guardedMarket]);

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
