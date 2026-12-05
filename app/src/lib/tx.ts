/**
 * Writes from the connected wallet. Every write is simulated first, so a transaction that would
 * revert is explained before the wallet is asked to sign.
 */
import { maxUint256, type Address, type Hash, type PublicClient } from "viem";
import {
  marketFactoryAbi,
  perpMarketAbi,
  testTokenLauncherAbi,
  testUsdcAbi,
} from "@/generated/abis";
import { currentMarginToken, MARGIN_DECIMALS, supportedMarginToken } from "./marginToken";
import { selectedNetwork } from "./selectedNetwork";
import { loadWallet } from "./walletLoader";

/** Market functions, plus the USDC token's errors so a failed transfer inside them decodes. */
export const marketAbi = [
  ...perpMarketAbi,
  ...testUsdcAbi.filter((item) => item.type === "error"),
] as const;

const usdcErrors = testUsdcAbi.filter((item) => item.type === "error");

/** Factory functions, plus the USDC token's errors for the stake transfer. */
export const factoryAbi = [...marketFactoryAbi, ...usdcErrors] as const;

/** Launcher functions, plus the USDC token's errors for the launch payment. */
export const launcherAbi = [...testTokenLauncherAbi, ...usdcErrors] as const;

/**
 * The chain a write goes to: the selected network's. Amounts are typed and shown with the
 * decimals every market uses, so nothing is sent until the margin token read from the factory
 * agrees.
 */
function writeChain(): number {
  const token = currentMarginToken();
  if (token === null) {
    throw new Error("The margin token has not been read from the market factory yet. Try again.");
  }
  if (!supportedMarginToken(token)) {
    throw new Error(
      `${token.symbol} reports ${token.decimals} decimals, but markets use ${MARGIN_DECIMALS}, so this site sends nothing on this network.`,
    );
  }
  return selectedNetwork().CHAIN_ID;
}

/** Most a close may fill worse than its simulated price, in basis points. */
export const CLOSE_SLIPPAGE_BPS = 100n;

export async function approveUsdc(usdc: Address, spender: Address, amount: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: usdc,
    abi: testUsdcAbi,
    functionName: "approve",
    args: [spender, amount],
  });
  return core.writeContract(config, request);
}

export async function depositMargin(market: Address, amount: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "depositMargin",
    args: [amount],
  });
  return core.writeContract(config, request);
}

export async function withdrawMargin(market: Address, amount: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "withdrawMargin",
    args: [amount],
  });
  return core.writeContract(config, request);
}

export async function closePosition(market: Address, limitPrice: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "close",
    args: [limitPrice],
  });
  return core.writeContract(config, request);
}

export interface ClosePreview {
  fillPrice: bigint;
  realizedPnl: bigint;
  profitPaid: bigint;
  tradingFee: bigint;
  skewFee: bigint;
  /** The limit the close is sent with: the simulated fill, less the allowed slippage. */
  limitPrice: bigint;
}

/**
 * What closing `account`'s position would do now, as the market itself computes it. Works for
 * any account, without a wallet. A long closes by selling, so its limit is the lowest price
 * accepted; a short buys, so its limit is the highest.
 */
export async function previewClose(
  client: PublicClient,
  market: Address,
  account: Address,
  size: bigint,
): Promise<ClosePreview> {
  const selling = size > 0n;
  const { result } = await client.simulateContract({
    account,
    address: market,
    abi: marketAbi,
    functionName: "close",
    args: [selling ? 0n : maxUint256],
  });
  const limitPrice = selling
    ? (result.fillPrice * (10_000n - CLOSE_SLIPPAGE_BPS)) / 10_000n
    : (result.fillPrice * (10_000n + CLOSE_SLIPPAGE_BPS) + 9_999n) / 10_000n;
  return { ...result, limitPrice };
}

export async function depositLiquidity(market: Address, amount: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "depositLiquidity",
    args: [amount],
  });
  return core.writeContract(config, request);
}

/** Starts the cooldown for `shares`; replaces any earlier request. */
export async function requestWithdrawal(market: Address, shares: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "requestWithdrawal",
    args: [shares],
  });
  return core.writeContract(config, request);
}

export async function withdrawLiquidity(market: Address): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "withdrawLiquidity",
  });
  return core.writeContract(config, request);
}

/** Starts the market's one-way wind-down. Creator only; it cannot be undone. */
export async function startWindDown(market: Address): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "startWindDown",
  });
  return core.writeContract(config, request);
}

/** Closes `account`'s position in a wound-down market, once its seven days have passed. */
export async function closeExpired(market: Address, account: Address): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "closeExpired",
    args: [account],
  });
  return core.writeContract(config, request);
}

/** Opens, adds to, reduces or flips a position by `sizeDelta` (signed, 18 decimals). */
export async function openTrade(market: Address, sizeDelta: bigint, limit: bigint): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: market,
    abi: marketAbi,
    functionName: "trade",
    args: [sizeDelta, limit],
  });
  return core.writeContract(config, request);
}

/** What `trade(sizeDelta, limit)` from `account` would do now, as the market computes it. */
export async function previewTrade(
  client: PublicClient,
  market: Address,
  account: Address,
  sizeDelta: bigint,
  limit: bigint,
) {
  const { result } = await client.simulateContract({
    account,
    address: market,
    abi: marketAbi,
    functionName: "trade",
    args: [sizeDelta, limit],
  });
  return result;
}

/** The market's liquidation price for a position it does not hold yet; null when there is none. */
export async function liquidationPriceFor(
  client: PublicClient,
  market: Address,
  size: bigint,
  entry: bigint,
  margin: bigint,
): Promise<bigint | null> {
  const [ok, price] = await client.readContract({
    address: market,
    abi: perpMarketAbi,
    functionName: "liquidationPriceFor",
    args: [size, entry, margin],
  });
  return ok ? price : null;
}

/** Starts the factory's watch on `pool`, asking it to keep `cardinalityNext` price readings. */
export async function registerPool(
  factory: Address,
  pool: Address,
  cardinalityNext: number,
): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: factory,
    abi: factoryAbi,
    functionName: "registerPool",
    args: [pool, cardinalityNext],
  });
  return core.writeContract(config, request);
}

/** Launches the market for `pool` on `tier` (0 Guarded, 1 Standard) with `stake` USDC. */
export async function createMarket(
  factory: Address,
  pool: Address,
  tier: number,
  stake: bigint,
): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: factory,
    abi: factoryAbi,
    functionName: "createMarket",
    args: [pool, tier, stake],
  });
  return core.writeContract(config, request);
}

/** Claims test USDC from the faucet. */
export async function claimTestUsdc(usdc: Address): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: usdc,
    abi: testUsdcAbi,
    functionName: "claim",
  });
  return core.writeContract(config, request);
}

/** Launches a test token with its test USDC pool, registered with the market factory. */
export async function launchTestToken(launcher: Address): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId: writeChain(),
    address: launcher,
    abi: launcherAbi,
    functionName: "launch",
  });
  return core.writeContract(config, request);
}
