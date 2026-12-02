import {type Address, parseEventLogs} from "viem";
import {perpMarketAbi} from "../abi/index.js";
import type {KeeperContext} from "../context.js";
import {type MarketState, openAccounts} from "../markets.js";

/**
 * Liquidates every account the market reports below maintenance. The market decides how much
 * to cut: back to the tier's target first, in full only when a cut is not enough. An account
 * still below maintenance afterwards is cut again on a later pass. Returns the accounts
 * liquidated.
 */
export async function liquidateAccounts(
  ctx: KeeperContext,
  market: MarketState,
): Promise<Address[]> {
  const accounts = openAccounts(market);
  const flags = await ctx.read(() =>
    Promise.all(
      accounts.map((account) =>
        ctx.publicClient.readContract({
          address: market.address,
          abi: perpMarketAbi,
          functionName: "isLiquidatable",
          args: [account],
        }),
      ),
    ),
  );

  const done: Address[] = [];
  for (const [i, account] of accounts.entries()) {
    if (!flags[i]) continue;
    const outcome = await ctx.sender.send({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "liquidate",
      args: [account],
      action: "liquidated",
      fields: {market: market.address, account},
      details: (receipt) => {
        const [event] = parseEventLogs({abi: perpMarketAbi, eventName: "Liquidated", logs: receipt.logs});
        if (event === undefined) return {};
        const {sizeClosed, sizeLeft, price, fee, bounty, insuranceBounty} = event.args;
        if (sizeLeft === 0n) market.sizes.delete(account);
        else market.sizes.set(account, sizeLeft);
        return {sizeClosed, sizeLeft, price, fee, bounty, insuranceBounty};
      },
    });
    if (outcome.status === "confirmed") done.push(account);
  }
  return done;
}
