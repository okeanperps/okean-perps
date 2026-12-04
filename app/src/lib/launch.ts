/**
 * Reads what launching a market needs: the token's USDC pools on the DEX factory the market
 * factory accepts, each pool's registration, and whether each tier qualifies yet. Every number
 * comes from the chain, the tiers' from `MarketFactory.tierParams`.
 */
import { zeroAddress, type Address, type PublicClient } from "viem";
import {
  ierc20MetadataAbi,
  iUniswapV3FactoryAbi,
  marketFactoryAbi,
  testUsdcAbi,
} from "@/generated/abis";
import { describeError } from "./errors";
import type { Tier } from "./indexer";
import { TIER_INDEX, TIER_ORDER, type TierParams } from "./trade";

/** The fee levels a Uniswap v3 factory enables by default, in hundredths of a basis point. */
export const FEE_LEVELS = [100, 500, 3000, 10000] as const;
/** Fee levels whose tick spacing is below the factory's minimum of 10. */
const TOO_FINE = new Set<number>([100]);

export interface TokenInfo {
  address: Address;
  symbol: string | null;
  decimals: number | null;
}

export interface FoundPool {
  address: Address;
  fee: number;
  /** USDC the pool holds, as a plain sign of its depth. */
  usdcBalance: bigint;
  /** Its fee level is too fine for a market (tick spacing under 10). */
  tooFine: boolean;
  /** UTC seconds the factory started watching it; null if never registered. */
  registeredAt: bigint | null;
  /** The pool's current market, if any. */
  market: Address | null;
}

export async function readToken(client: PublicClient, token: Address): Promise<TokenInfo> {
  const [symbol, decimals] = await Promise.all([
    client
      .readContract({ address: token, abi: ierc20MetadataAbi, functionName: "symbol" })
      .catch(() => null),
    client
      .readContract({ address: token, abi: ierc20MetadataAbi, functionName: "decimals" })
      .catch(() => null),
  ]);
  return { address: token, symbol, decimals };
}

/** The token a registered pool pairs with USDC; null when the factory never registered it. */
export async function registeredToken(
  client: PublicClient,
  factory: Address,
  pool: Address,
): Promise<Address | null> {
  const reg = await client.readContract({
    address: factory,
    abi: marketFactoryAbi,
    functionName: "registration",
    args: [pool],
  });
  return reg.registeredAt === 0n ? null : reg.token;
}

/** Every USDC pool of `token` on the DEX factory the market factory accepts. */
export async function findPools(
  client: PublicClient,
  factory: Address,
  token: Address,
): Promise<FoundPool[]> {
  const [dex, usdc] = await Promise.all([
    client.readContract({ address: factory, abi: marketFactoryAbi, functionName: "dexFactory" }),
    client.readContract({ address: factory, abi: marketFactoryAbi, functionName: "usdc" }),
  ]);
  const pools = await Promise.all(
    FEE_LEVELS.map(async (fee) => ({
      fee,
      address: await client.readContract({
        address: dex,
        abi: iUniswapV3FactoryAbi,
        functionName: "getPool",
        args: [token, usdc, fee],
      }),
    })),
  );
  return Promise.all(
    pools
      .filter((p) => p.address !== zeroAddress)
      .map(async ({ fee, address }): Promise<FoundPool> => {
        const [usdcBalance, reg, market] = await Promise.all([
          client.readContract({
            address: usdc,
            abi: testUsdcAbi,
            functionName: "balanceOf",
            args: [address],
          }),
          client.readContract({
            address: factory,
            abi: marketFactoryAbi,
            functionName: "registration",
            args: [address],
          }),
          client.readContract({
            address: factory,
            abi: marketFactoryAbi,
            functionName: "marketOf",
            args: [address],
          }),
        ]);
        return {
          address,
          fee,
          usdcBalance,
          tooFine: TOO_FINE.has(fee),
          registeredAt: reg.registeredAt === 0n ? null : reg.registeredAt,
          market: market === zeroAddress ? null : market,
        };
      }),
  );
}

export interface TierReadiness {
  tier: Tier;
  /** UTC seconds the tier's watch period ends for this pool. */
  readyAt: bigint;
  /** What a launch would get now; null when the factory refuses to say yet. */
  moveCost: bigint | null;
  maxOpenInterest: bigint | null;
  /** Why it does not qualify now; null when it does. */
  reason: string | null;
}

/** Whether each tier could launch on `pool` now, and why not, from the factory's own preview. */
export async function readTierReadiness(
  client: PublicClient,
  factory: Address,
  pool: Address,
  registeredAt: bigint,
  params: Record<Tier, TierParams>,
): Promise<TierReadiness[]> {
  return Promise.all(
    TIER_ORDER.map(async (tier): Promise<TierReadiness> => {
      const readyAt = registeredAt + params[tier].minPoolAge;
      try {
        const [moveCost, maxOpenInterest] = await client.readContract({
          address: factory,
          abi: marketFactoryAbi,
          functionName: "preview",
          args: [pool, TIER_INDEX[tier]],
        });
        const deepEnough = moveCost >= params[tier].minMoveCost;
        return {
          tier,
          readyAt,
          moveCost,
          maxOpenInterest,
          reason: deepEnough
            ? null
            : "The pool is not deep enough for this tier yet: moving its price 2% must cost more.",
        };
      } catch (error) {
        return {
          tier,
          readyAt,
          moveCost: null,
          maxOpenInterest: null,
          reason: describeError(error),
        };
      }
    }),
  );
}

/** Fee level as a percentage, e.g. 3000 -> "0.30%". */
export function formatFee(fee: number): string {
  return `${(fee / 10_000).toFixed(2)}%`;
}
