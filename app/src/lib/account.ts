/**
 * Reads one account's positions, margin and vault shares in every market, from the chain only,
 * so exits stay reachable when the indexer is down.
 */
import type { Address, PublicClient } from "viem";
import { perpMarketAbi, poolTwapAdapterAbi } from "@/generated/abis";
import type { PriceStatus } from "./indexer";
import { listMarkets, priceStatusOf, type MarketInfo } from "./markets";
import { heldShares } from "./vault";
import { windDownFrom } from "./windDown";

export interface AccountPosition {
  market: MarketInfo;
  /** Signed, 18 decimals: positive long, negative short. Zero when only margin is left. */
  size: bigint;
  entryPrice: bigint;
  margin: bigint;
  /** Margin after funding, plus unrealized PnL at the mark. */
  equity: bigint;
  maintenance: bigint;
  withdrawable: bigint;
  /** Funding owed now: positive means the account pays. */
  pendingFunding: bigint;
  liquidatable: boolean;
  /**
   * Mark at which the position becomes liquidatable (at or below it for a long, at or above for
   * a short), from the market's own view; null without a position or when there is none.
   */
  liquidationPrice: bigint | null;
  markPrice: bigint;
  priceStatus: PriceStatus;
  /**
   * When anyone may close the position (UTC seconds) in a market that is winding down, or null
   * while it is not.
   */
  windDownOpensAt: bigint | null;
}

export interface AccountLiquidity {
  market: MarketInfo;
  shares: bigint;
  /** Shares at the withdrawal value per share, in USDC. */
  value: bigint;
  /** Shares asked to withdraw, and when they can be (UTC seconds); null without a request. */
  request: { shares: bigint; availableAt: bigint; closesAt: bigint } | null;
  /** True when the shares were written off after the vault's liquidity hit zero. */
  writtenOff: boolean;
}

export interface AccountState {
  positions: AccountPosition[];
  liquidity: AccountLiquidity[];
  /** Markets that could not be read just now. */
  unreadable: Address[];
}

/** `account`'s position, margin and vault shares in one market. */
export async function readAccountIn(
  client: PublicClient,
  account: Address,
  info: MarketInfo,
): Promise<{ position: AccountPosition | null; liquidity: AccountLiquidity | null }> {
  const market = { address: info.address, abi: perpMarketAbi } as const;
  const [[size, entryPrice], margin, shares, [requestShares, availableAt]] = await Promise.all([
    client.readContract({ ...market, functionName: "positions", args: [account] }),
    client.readContract({ ...market, functionName: "margin", args: [account] }),
    client.readContract({ ...market, functionName: "sharesOf", args: [account] }),
    client.readContract({ ...market, functionName: "withdrawalRequest", args: [account] }),
  ]);

  let position: AccountPosition | null = null;
  if (size !== 0n || margin !== 0n) {
    const adapter = { address: info.adapter, abi: poolTwapAdapterAbi } as const;
    const [
      equity,
      maintenance,
      withdrawable,
      pendingFunding,
      liquidatable,
      [liquidationOk, liquidationPrice],
      markPrice,
      status,
      windDownOpensAt,
    ] = await Promise.all([
      client.readContract({ ...market, functionName: "equity", args: [account] }),
      client.readContract({ ...market, functionName: "maintenanceMargin", args: [account] }),
      client.readContract({ ...market, functionName: "withdrawable", args: [account] }),
      client.readContract({ ...market, functionName: "pendingFunding", args: [account] }),
      client.readContract({ ...market, functionName: "isLiquidatable", args: [account] }),
      client.readContract({ ...market, functionName: "liquidationPrice", args: [account] }),
      client.readContract({ ...adapter, functionName: "lastPrice" }),
      client.readContract({ ...adapter, functionName: "status" }),
      client.readContract({ ...market, functionName: "closeExpiredOpensAt" }),
    ]);
    position = {
      market: info,
      size,
      entryPrice,
      margin,
      equity,
      maintenance,
      withdrawable,
      pendingFunding,
      liquidatable,
      liquidationPrice: size !== 0n && liquidationOk ? liquidationPrice : null,
      markPrice,
      priceStatus: priceStatusOf(status),
      windDownOpensAt: windDownFrom(windDownOpensAt),
    };
  }

  let liquidity: AccountLiquidity | null = null;
  if (shares !== 0n || requestShares !== 0n) {
    const [nav, totalShares, window] = await Promise.all([
      client.readContract({ ...market, functionName: "navForWithdrawal" }),
      client.readContract({ ...market, functionName: "totalShares" }),
      client.readContract({ ...market, functionName: "WITHDRAWAL_WINDOW" }),
    ]);
    liquidity = {
      market: info,
      shares,
      value: totalShares === 0n ? 0n : (shares * nav) / totalShares,
      ...heldShares(shares, requestShares, availableAt, window),
    };
  }
  return { position, liquidity };
}

/** Everything `account` holds across the factory's markets, newest market first. */
export async function readAccount(
  client: PublicClient,
  factory: Address,
  account: Address,
): Promise<AccountState> {
  const listed = await listMarkets(client, factory);
  const state: AccountState = { positions: [], liquidity: [], unreadable: [] };
  const results = await Promise.all(
    listed.map(async (entry) => {
      if (!entry.ok) return { address: entry.address, result: null };
      try {
        return {
          address: entry.info.address,
          result: await readAccountIn(client, account, entry.info),
        };
      } catch {
        return { address: entry.info.address, result: null };
      }
    }),
  );
  for (const { address, result } of results) {
    if (!result) {
      state.unreadable.push(address);
      continue;
    }
    if (result.position) state.positions.push(result.position);
    if (result.liquidity) state.liquidity.push(result.liquidity);
  }
  return state;
}
