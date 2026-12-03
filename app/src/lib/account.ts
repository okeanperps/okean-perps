/**
 * Reads one account's positions, margin and vault shares in every market, from the chain only,
 * so exits stay reachable when the indexer is down.
 */
import type { Address, PublicClient } from "viem";
import { perpMarketAbi, poolTwapAdapterAbi } from "@/generated/abis";
import type { PriceStatus } from "./indexer";
import { listMarkets, priceStatusOf, type MarketInfo } from "./markets";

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
  markPrice: bigint;
  priceStatus: PriceStatus;
}

export interface AccountLiquidity {
  market: MarketInfo;
  shares: bigint;
  /** Shares at the withdrawal value per share, in USDC. */
  value: bigint;
  /** Shares asked to withdraw, and when they can be (UTC seconds); null without a request. */
  request: { shares: bigint; availableAt: bigint; closesAt: bigint } | null;
}

export interface AccountState {
  positions: AccountPosition[];
  liquidity: AccountLiquidity[];
  /** Markets that could not be read just now. */
  unreadable: Address[];
}

async function readMarket(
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
    const [equity, maintenance, withdrawable, pendingFunding, liquidatable, markPrice, status] =
      await Promise.all([
        client.readContract({ ...market, functionName: "equity", args: [account] }),
        client.readContract({ ...market, functionName: "maintenanceMargin", args: [account] }),
        client.readContract({ ...market, functionName: "withdrawable", args: [account] }),
        client.readContract({ ...market, functionName: "pendingFunding", args: [account] }),
        client.readContract({ ...market, functionName: "isLiquidatable", args: [account] }),
        client.readContract({ ...adapter, functionName: "lastPrice" }),
        client.readContract({ ...adapter, functionName: "status" }),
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
      markPrice,
      priceStatus: priceStatusOf(status),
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
      request:
        requestShares === 0n
          ? null
          : { shares: requestShares, availableAt, closesAt: availableAt + window },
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
          result: await readMarket(client, account, entry.info),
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
