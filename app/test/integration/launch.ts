import { getContractAddress, maxUint256, type Address } from "viem";
import { marketFactoryAbi, testUsdcAbi } from "@/generated/abis";
import { USDC } from "../fixtures";
import { randomAddress } from "../fixtures";
import { artifact, type LocalChain } from "./anvil";

export const FEE = 3000;
/** About 1 USDC per token for an 18-decimal token with USDC as token1. */
export const ONE_USDC_TICK = -276_324;
/** Deep enough for both tiers: about 199,000 USDC to move the price 2%. */
export const DEEP = 2n * 10n ** 19n;
export const GUARDED = 0;
export const STANDARD = 1;

export interface Launched {
  factory: Address;
  usdc: Address;
  guardedMarket: Address;
  standardMarket: Address;
}

/** Deploys the factory with its deployer, a mock DEX factory and test USDC. */
export async function deployFactory(
  chain: LocalChain,
): Promise<{ factory: Address; usdc: Address; dex: Address }> {
  const usdc = await chain.deploy("TestUSDC");
  const dex = await chain.deploy("MockDexFactory");
  const poolBand = await chain.deploy("PoolBand");
  const nonce = await chain.publicClient.getTransactionCount({ address: chain.account.address });
  const predicted = getContractAddress({ from: chain.account.address, nonce: BigInt(nonce + 1) });
  const deployer = await chain.deploy("MarketDeployer", [predicted]);
  const factory = await chain.deploy("MarketFactory", [usdc, randomAddress(), dex, deployer], {
    PoolBand: poolBand,
  });
  if (factory !== predicted) throw new Error("factory address differs from the deployer's");
  return { factory, usdc, dex };
}

/**
 * Deploys the factory with its deployer and test USDC, then launches a Guarded and a Standard
 * market on two fresh pools, each with its tier's minimum stake and a fresh price.
 */
export async function launchTwoMarkets(chain: LocalChain): Promise<Launched> {
  const { factory, usdc, dex } = await deployFactory(chain);
  await chain.write(usdc, testUsdcAbi, "claim");
  await chain.write(usdc, testUsdcAbi, "approve", [factory, maxUint256]);

  async function newPool(symbol: string): Promise<Address> {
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

  const guardedPool = await newPool("GRD");
  const standardPool = await newPool("STD");
  await chain.increaseTime(24 * 3600 + 60);
  const guardedMarket = await launch(guardedPool, GUARDED, 2_000n * USDC);
  await chain.increaseTime(6 * 24 * 3600);
  const standardMarket = await launch(standardPool, STANDARD, 5_000n * USDC);

  await chain.increaseTime(60);
  for (const market of [guardedMarket, standardMarket]) {
    await updatePrice(chain, factory, market);
  }
  return { factory, usdc, guardedMarket, standardMarket };
}

/** Pushes a fresh price to `market`'s adapter. */
export async function updatePrice(chain: LocalChain, factory: Address, market: Address) {
  const info = await chain.read<{ adapter: Address }>(factory, marketFactoryAbi, "info", [market]);
  await chain.write(info.adapter, artifact("PoolTwapAdapter").abi, "update");
}
