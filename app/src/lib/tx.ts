/**
 * Writes from the connected wallet. Every write is simulated first, so a transaction that would
 * revert is explained before the wallet is asked to sign.
 */
import { simulateContract, writeContract } from "@wagmi/core";
import { maxUint256, type Address, type Hash, type PublicClient } from "viem";
import { perpMarketAbi, testUsdcAbi } from "@/generated/abis";
import { elysiumTestnet } from "./chain";
import { wagmiConfig } from "./wallet";

/** Market functions, plus the USDC token's errors so a failed transfer inside them decodes. */
export const marketAbi = [
  ...perpMarketAbi,
  ...testUsdcAbi.filter((item) => item.type === "error"),
] as const;

const chainId = elysiumTestnet.id;

/** Most a close may fill worse than its simulated price, in basis points. */
export const CLOSE_SLIPPAGE_BPS = 100n;

export async function approveUsdc(usdc: Address, spender: Address, amount: bigint): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: usdc,
    abi: testUsdcAbi,
    functionName: "approve",
    args: [spender, amount],
  });
  return writeContract(wagmiConfig, request);
}

export async function depositMargin(market: Address, amount: bigint): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "depositMargin",
    args: [amount],
  });
  return writeContract(wagmiConfig, request);
}

export async function withdrawMargin(market: Address, amount: bigint): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "withdrawMargin",
    args: [amount],
  });
  return writeContract(wagmiConfig, request);
}

export async function closePosition(market: Address, limitPrice: bigint): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "close",
    args: [limitPrice],
  });
  return writeContract(wagmiConfig, request);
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
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "depositLiquidity",
    args: [amount],
  });
  return writeContract(wagmiConfig, request);
}

/** Starts the cooldown for `shares`; replaces any earlier request. */
export async function requestWithdrawal(market: Address, shares: bigint): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "requestWithdrawal",
    args: [shares],
  });
  return writeContract(wagmiConfig, request);
}

export async function withdrawLiquidity(market: Address): Promise<Hash> {
  const { request } = await simulateContract(wagmiConfig, {
    chainId,
    address: market,
    abi: marketAbi,
    functionName: "withdrawLiquidity",
  });
  return writeContract(wagmiConfig, request);
}
