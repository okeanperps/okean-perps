/**
 * A market's wind-down, as its contract reports it, and how to find the positions left in it.
 * The creator can start a one-way wind-down: the market turns close-only, and from
 * closeExpiredOpensAt anyone may close any position left, as its holder's own close would but
 * without fees or bounty.
 */
import type { Address, PublicClient } from "viem";
import { perpMarketAbi } from "@/generated/abis";
import { getMarketTradesPage, type Trade } from "./indexer";
import { DEFAULT_NETWORK, type NetworkKey } from "./network";

/**
 * When anyone may start closing the positions left (UTC seconds), or null while the market is
 * not winding down. The contract returns zero before the wind-down has started.
 */
export async function readWindDownOpensAt(
  client: PublicClient,
  market: Address,
): Promise<bigint | null> {
  const opensAt = await client.readContract({
    address: market,
    abi: perpMarketAbi,
    functionName: "closeExpiredOpensAt",
  });
  return windDownFrom(opensAt);
}

/** The contract's closeExpiredOpensAt as the app holds it: null for zero. */
export function windDownFrom(opensAt: bigint): bigint | null {
  return opensAt === 0n ? null : opensAt;
}

/** Whether anyone may close the positions left at `now` (UTC seconds). */
export function closeExpiredOpen(opensAt: bigint | null, now: bigint): boolean {
  return opensAt !== null && now >= opensAt;
}

/**
 * Accounts whose latest trade, in a list newest first, left them a position. Every trade, close,
 * liquidation and expiry close is listed with the size it left, so the first entry per account
 * is its current size.
 */
export function openAccountsFromTrades(
  trades: readonly Pick<Trade, "account" | "newSize">[],
  seen = new Set<string>(),
): Address[] {
  const open: Address[] = [];
  for (const trade of trades) {
    const key = trade.account.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (BigInt(trade.newSize) !== 0n) open.push(trade.account);
  }
  return open;
}

/** Most trade pages read to find the positions left: 40 pages of 500 trades. */
export const MAX_TRADE_PAGES = 40;

export interface OpenAccounts {
  /** Accounts holding a position now, checked on chain. */
  accounts: Address[];
  /** False when the market has more trades than were read, so some may be missing. */
  complete: boolean;
}

/**
 * The accounts holding a position in `market`. The indexer's trade list names the candidates;
 * each one is then read on chain, so an account is only listed while it really holds a position.
 */
export async function findOpenAccounts(
  client: PublicClient,
  market: Address,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
): Promise<OpenAccounts> {
  const seen = new Set<string>();
  const candidates: Address[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await getMarketTradesPage(market, cursor, signal, network);
    candidates.push(...openAccountsFromTrades(page.trades, seen));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < MAX_TRADE_PAGES);

  const sizes = await Promise.all(
    candidates.map((account) =>
      client.readContract({
        address: market,
        abi: perpMarketAbi,
        functionName: "positions",
        args: [account],
      }),
    ),
  );
  return {
    accounts: candidates.filter((_, i) => sizes[i]![0] !== 0n),
    complete: cursor === null,
  };
}

/**
 * The liquidation terms the contracts fix: the fee on the closed notional at the mark, the most
 * the caller's half of it pays, and the most insurance pays the caller when the margin left
 * cannot pay the fee (never more than the fee that was due). Checked against the market's own
 * constants in the integration tests.
 */
export const LIQUIDATION_TERMS = {
  feeBps: 100n,
  bountyCap: 100_000_000n,
  underwaterBounty: 5_000_000n,
} as const;
