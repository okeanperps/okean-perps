import type {Address} from "viem";
import {perpMarketAbi, priceAdapterAbi} from "../abi/index.js";
import type {KeeperContext} from "../context.js";
import type {MarketState} from "../markets.js";

export interface PriceDueInput {
  /** Chain time of the latest block, in seconds. */
  now: bigint;
  lastUpdatedAt: bigint;
  minUpdateInterval: bigint;
  hasOpenInterest: boolean;
  activeAge: bigint;
  idleAge: bigint;
}

/**
 * A push is due once the adapter would take one (its minimum interval has passed) and the
 * price is older than the active age on a market with open interest, or the idle age on any
 * market, so an idle market never drifts into close-only.
 */
export function priceDue(i: PriceDueInput): boolean {
  if (i.now < i.lastUpdatedAt + i.minUpdateInterval) return false;
  const age = i.now - i.lastUpdatedAt;
  return age >= (i.hasOpenInterest ? i.activeAge : i.idleAge);
}

/** Pushes the market's price when due and when the adapter would accept it. */
export async function pushPriceIfDue(
  ctx: KeeperContext,
  market: MarketState,
  adapter: Address,
  now: bigint,
): Promise<boolean> {
  const {publicClient} = ctx;
  const [lastUpdatedAt, longSize, shortSize] = await ctx.read(() =>
    Promise.all([
      publicClient.readContract({address: adapter, abi: priceAdapterAbi, functionName: "lastUpdatedAt"}),
      publicClient.readContract({address: market.address, abi: perpMarketAbi, functionName: "longSize"}),
      publicClient.readContract({address: market.address, abi: perpMarketAbi, functionName: "shortSize"}),
    ]),
  );
  const due = priceDue({
    now,
    lastUpdatedAt,
    minUpdateInterval: market.minUpdateInterval ?? 0n,
    hasOpenInterest: longSize !== 0n || shortSize !== 0n,
    activeAge: ctx.config.priceActiveAge,
    idleAge: ctx.config.priceIdleAge,
  });
  if (!due) return false;

  const outcome = await ctx.sender.send({
    address: adapter,
    abi: priceAdapterAbi,
    functionName: "update",
    args: [],
    action: "price_pushed",
    fields: {market: market.address, adapter, priceAge: now - lastUpdatedAt},
    accept: (result) => result === true,
  });
  return outcome.status === "confirmed";
}
