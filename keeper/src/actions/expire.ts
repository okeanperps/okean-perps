import {type Address, parseEventLogs} from "viem";
import {perpMarketAbi} from "../abi/index.js";
import type {KeeperContext} from "../context.js";
import {type MarketState, openAccounts} from "../markets.js";

/**
 * closeExpired is open once the market's wind-down has run its course: `opensAt` is zero
 * before the wind-down has started.
 */
export function closeExpiredOpen(opensAt: bigint, now: bigint): boolean {
  return opensAt !== 0n && now >= opensAt;
}

/**
 * The time closeExpired opens on `market`, read until the wind-down starts. A wind-down cannot
 * be undone, so once set it is kept and never read again.
 */
async function opensAt(ctx: KeeperContext, market: MarketState): Promise<bigint> {
  if (market.closeExpiredOpensAt !== 0n) return market.closeExpiredOpensAt;
  const value = await ctx.read(() =>
    ctx.publicClient.readContract({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "closeExpiredOpensAt",
    }),
  );
  market.closeExpiredOpensAt = value;
  return value;
}

/**
 * On a market whose wind-down has expired, closes every position still open with closeExpired,
 * which closes it as its holder's own close would, without fees or bounty. Returns the accounts
 * closed.
 */
export async function closeExpiredPositions(
  ctx: KeeperContext,
  market: MarketState,
  now: bigint,
): Promise<Address[]> {
  if (!closeExpiredOpen(await opensAt(ctx, market), now)) return [];

  const done: Address[] = [];
  for (const account of openAccounts(market)) {
    const outcome = await ctx.sender.send({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "closeExpired",
      args: [account],
      action: "expired_closed",
      fields: {market: market.address, account},
      details: (receipt) => {
        const [event] = parseEventLogs({
          abi: perpMarketAbi,
          eventName: "PositionChanged",
          args: {account},
          logs: receipt.logs,
        });
        market.sizes.delete(account);
        if (event === undefined) return {};
        const {sizeDelta, fillPrice, realizedPnl} = event.args;
        return {sizeClosed: -sizeDelta, fillPrice, realizedPnl};
      },
    });
    if (outcome.status === "confirmed") done.push(account);
  }
  return done;
}
