import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Account, Address } from "viem";
import { artifact, link, type TestChain } from "./chain.js";

export const usdcArtifact = artifact("TestUSDC.sol");
export const factoryArtifact = artifact("MarketFactory.sol");
export const marketArtifact = artifact("PerpMarket.sol");
export const adapterArtifact = artifact("PoolTwapAdapter.sol");
const deployerArtifact = artifact("MarketDeployer.sol");
const poolBandArtifact = artifact("PoolBand.sol");
const launcherArtifact = artifact("TestTokenLauncher.sol");
const tokenArtifact = artifact("MockERC20Decimals.sol");
const dexArtifact = artifact("MockDexFactory.sol");
export const poolArtifact = artifact("MockLaunchPool.sol");

const FEE = 3000;
/** About 1 USDC per token for an 18-decimal token with USDC as token1. */
export const ONE_USDC_TICK = -276_324;
/** Deep enough that moving the price 2% costs about 199,000 USDC. */
const DEEP = 20_000_000_000_000_000_000n;

export interface System {
  deployer: Account;
  treasury: Account;
  usdc: Address;
  factory: Address;
  pools: Address[];
  deployBlock: bigint;
  /** Holds the deployments file, as 99801.json. */
  dir: string;
}

/**
 * Deploys our contracts (test USDC, market deployer, market factory, test-token launcher;
 * markets and adapters come from the factory) and, as the DEX side, the contracts' own test
 * mocks: there is no DEX on a local chain.
 */
export async function deploySystem(chain: TestChain, poolCount = 2): Promise<System> {
  const deployer = await chain.account();
  const treasury = await chain.account();
  const deployBlock = (await chain.client.getBlockNumber()) + 1n;

  const usdc = await chain.deploy(deployer, usdcArtifact);
  const dex = await chain.deploy(deployer, dexArtifact);
  const poolBand = await chain.deploy(deployer, poolBandArtifact);
  const factoryCode = link(factoryArtifact, { PoolBand: poolBand });
  const predictedFactory = await chain.nextAddress(deployer.address, 1);
  const marketDeployer = await chain.deploy(deployer, deployerArtifact, [predictedFactory]);
  const factory = await chain.deploy(deployer, factoryCode, [usdc, treasury.address, dex, marketDeployer]);
  if (factory.toLowerCase() !== predictedFactory.toLowerCase()) throw new Error("factory address mismatch");
  const launcher = await chain.deploy(deployer, launcherArtifact, [factory]);

  const pools: Address[] = [];
  for (let i = 0; i < poolCount; i++) {
    const token = await chain.deploy(deployer, tokenArtifact, [`Token ${i}`, `TK${i}`, 18]);
    const pool = await chain.deploy(deployer, poolArtifact, [token, usdc, dex, FEE, ONE_USDC_TICK, DEEP]);
    await chain.send(deployer, dex, dexArtifact.abi, "setPool", [token, usdc, FEE, pool]);
    pools.push(pool);
  }

  const dir = mkdtempSync(join(tmpdir(), "indexer-test-"));
  writeFileSync(
    join(dir, "99801.json"),
    JSON.stringify({
      chainId: 99801,
      deployBlock: Number(deployBlock),
      contracts: { MarketFactory: factory, MarketDeployer: marketDeployer, TestUSDC: usdc, TestTokenLauncher: launcher },
      external: { UniswapV3Factory: dex },
    }),
  );
  return { deployer, treasury, usdc, factory, pools, deployBlock, dir };
}
