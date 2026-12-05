import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import type { IndexedMarket, MarketStats } from "@/lib/indexer";
import { setMarginToken } from "@/lib/marginToken";
import type { NetworkKey } from "@/lib/network";
import type { MarketInfo, MarketLive, MarketRow } from "@/lib/markets";

export function randomAddress(): Address {
  return privateKeyToAddress(generatePrivateKey());
}

export const WAD = 10n ** 18n;
export const USDC = 10n ** 6n;

/**
 * Stands in for the margin-token read from the market factory: `network`'s token is then known
 * to every part of the page by `symbol`, with the 6 decimals markets use.
 */
export function marginTokenRead(symbol = "USDC", network: NetworkKey = "elysium-testnet") {
  const token = { address: randomAddress(), symbol, decimals: 6 };
  setMarginToken(network, token);
  return token;
}

/** Stand-in for src/lib/contracts.ts, with random addresses made at runtime. */
export function contractsModule() {
  const deployments = {
    chainId: 99801,
    deployBlock: 0,
    contracts: {
      MarketFactory: randomAddress(),
      MarketDeployer: randomAddress(),
      TestUSDC: randomAddress(),
      TestTokenLauncher: randomAddress(),
    },
    external: {
      UniswapV3Factory: randomAddress(),
      UniswapV3SwapRouter: randomAddress(),
      WrappedHYPE: randomAddress(),
    },
  };
  const factoryAddress = deployments.contracts.MarketFactory;
  return {
    deploymentsByNetwork: { "elysium-testnet": deployments },
    factoriesByNetwork: { "elysium-testnet": factoryAddress },
    factoryFor: (key: NetworkKey) => (key === "elysium-testnet" ? factoryAddress : null),
    deployments,
    factoryAddress,
  };
}

/** Stand-in for src/lib/contracts.ts in a build made before any deployment. */
export function noContractsModule() {
  return {
    deploymentsByNetwork: {},
    factoriesByNetwork: {},
    factoryFor: () => null,
  };
}

/** A readable market row: 1 USDC price, 1,000 long and 400 short tokens, 2,000 USDC vault. */
export function marketRow(
  overrides: Partial<MarketInfo & MarketLive> = {},
): Extract<MarketRow, { ok: true }> {
  return {
    ok: true,
    address: randomAddress(),
    index: 0,
    pool: randomAddress(),
    token: randomAddress(),
    adapter: randomAddress(),
    tier: "guarded",
    creator: randomAddress(),
    createdAt: 1_800_000_000n,
    symbol: "TKN",
    active: true,
    price: WAD,
    priceTime: 1_800_000_000n,
    priceStatus: "live",
    longSize: 1_000n * WAD,
    shortSize: 400n * WAD,
    longOpenInterest: 1_000n * USDC,
    shortOpenInterest: 400n * USDC,
    skewNotional: 600n * USDC,
    skewSide: "long",
    skewCap: 1_000n * USDC,
    openInterestCap: 4_000n * USDC,
    vaultSize: 2_000n * USDC,
    insurance: 15n * USDC,
    windDownOpensAt: null,
    ...overrides,
  };
}

/** The indexer's view of `row`, with the given 24 h figures. */
export function indexedMarket(
  row: Extract<MarketRow, { ok: true }>,
  stats: Partial<MarketStats> = {},
): IndexedMarket {
  return {
    address: row.address.toLowerCase() as Address,
    pool: row.pool,
    token: row.token,
    adapter: row.adapter,
    tier: row.tier,
    creator: row.creator,
    maxOpenInterest: "0",
    createdAt: Number(row.createdAt),
    created: { block: 1, time: Number(row.createdAt), tx: `0x${"0".repeat(64)}`, logIndex: 0 },
    replacedBy: null,
    active: row.active,
    stats: {
      price: row.price.toString(),
      priceTime: Number(row.priceTime),
      priceStatus: row.priceStatus,
      priceChange24h: null,
      longSize: row.longSize.toString(),
      shortSize: row.shortSize.toString(),
      longOpenInterest: row.longOpenInterest.toString(),
      shortOpenInterest: row.shortOpenInterest.toString(),
      openInterestCap: row.openInterestCap.toString(),
      skew: (row.longSize - row.shortSize).toString(),
      skewNotional: row.skewNotional.toString(),
      skewCap: row.skewCap.toString(),
      fundingRatePerHour: null,
      volume24h: "0",
      trades24h: 0,
      vaultSize: row.vaultSize.toString(),
      creatorStake: row.vaultSize.toString(),
      liquidity: "0",
      shareValue: WAD.toString(),
      insurance: row.insurance.toString(),
      insuranceTarget: "0",
      badDebt: "0",
      haircutRatio: WAD.toString(),
      asOf: Number(row.priceTime),
      ...stats,
    },
  };
}
