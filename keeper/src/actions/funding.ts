import type {Address} from "viem";
import {perpMarketAbi} from "../abi/index.js";
import type {KeeperContext} from "../context.js";
import {type MarketState, openAccounts} from "../markets.js";

const BPS = 10_000n;

/**
 * A settle is useful once an account owes at least `settleBps` of its margin in funding: the
 * debt is then written into its margin before it can grow to the whole margin. Credits are
 * left for the account's own next touch. `settleBps` of zero turns settling off.
 */
export function fundingUseful(owed: bigint, margin: bigint, settleBps: bigint): boolean {
  if (settleBps === 0n || owed <= 0n) return false;
  return owed * BPS >= margin * settleBps;
}

/** Settles funding for accounts where it is useful, skipping `skip`. Returns those settled. */
export async function settleFunding(
  ctx: KeeperContext,
  market: MarketState,
  skip: ReadonlySet<Address>,
): Promise<Address[]> {
  if (ctx.config.fundingSettleBps === 0n) return [];
  const accounts = openAccounts(market).filter((a) => !skip.has(a));
  const readings = await ctx.read(() =>
    Promise.all(
      accounts.map((account) =>
        Promise.all([
          ctx.publicClient.readContract({
            address: market.address,
            abi: perpMarketAbi,
            functionName: "pendingFunding",
            args: [account],
          }),
          ctx.publicClient.readContract({
            address: market.address,
            abi: perpMarketAbi,
            functionName: "margin",
            args: [account],
          }),
        ]),
      ),
    ),
  );

  const done: Address[] = [];
  for (const [i, account] of accounts.entries()) {
    const reading = readings[i];
    if (reading === undefined) continue;
    const [owed, margin] = reading;
    if (!fundingUseful(owed, margin, ctx.config.fundingSettleBps)) continue;
    const outcome = await ctx.sender.send({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "settleFunding",
      args: [account],
      action: "funding_settled",
      fields: {market: market.address, account, owed, margin},
    });
    if (outcome.status === "confirmed") done.push(account);
  }
  return done;
}
