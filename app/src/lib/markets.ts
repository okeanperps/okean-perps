/**
 * Reads the market list from the chain: the factory's markets, each market's open interest,
 * caps and capital, and its price adapter's last accepted price. Nothing here needs the indexer.
 */
import type { Address, PublicClient } from "viem";
import {
  ierc20MetadataAbi,
  marketFactoryAbi,
  perpMarketAbi,
  poolTwapAdapterAbi,
} from "@/generated/abis";
import type { PriceStatus, Tier } from "./indexer";
import { windDownFrom } from "./windDown";

/** Order of the contracts' Tier enum (MarketTiers.Tier). */
const TIERS: readonly Tier[] = ["guarded", "standard"];
/** Order of the contracts' PriceStatus enum (IPriceAdapter). */
const PRICE_STATUSES: readonly PriceStatus[] = ["live", "closeOnly", "paused"];

/** Sizes and prices both carry 18 decimals and USDC 6, so size x price / 1e30 is USDC. */
const SIZE_PRICE_TO_USDC = 10n ** 30n;

export function notionalUsdc(size: bigint, price: bigint): bigint {
  return (size * price) / SIZE_PRICE_TO_USDC;
}

export interface MarketInfo {
  address: Address;
  /** Position in the factory's list; higher is newer. */
  index: number;
  pool: Address;
  token: Address;
  adapter: Address;
  tier: Tier;
  creator: Address;
  createdAt: bigint;
  /** The token's symbol, or null when its contract does not answer. */
  symbol: string | null;
}

export interface MarketLive {
  /** False once a later market replaced this one on the same pool. */
  active: boolean;
  price: bigint;
  priceTime: bigint;
  priceStatus: PriceStatus;
  longSize: bigint;
  shortSize: bigint;
  longOpenInterest: bigint;
  shortOpenInterest: bigint;
  /** |long - short| at the last price, in USDC. */
  skewNotional: bigint;
  /** Which side is crowded, or null when balanced. */
  skewSide: "long" | "short" | null;
  skewCap: bigint;
  openInterestCap: bigint;
  vaultSize: bigint;
  insurance: bigint;
  /**
   * When anyone may close the positions left (UTC seconds), or null while the market is not
   * winding down. A winding-down market is close-only.
   */
  windDownOpensAt: bigint | null;
}

export type MarketRow =
  ({ ok: true } & MarketInfo & MarketLive) | { ok: false; address: Address; index: number };

// Launch details never change after creation, so each market's are read once per visit: per
// chain, since the demo networks share factory and market addresses with different pools.
const infoCache = new Map<string, Promise<MarketInfo>>();

async function readInfo(
  client: PublicClient,
  factory: Address,
  address: Address,
  index: number,
): Promise<MarketInfo> {
  const info = await client.readContract({
    address: factory,
    abi: marketFactoryAbi,
    functionName: "info",
    args: [address],
  });
  const symbol = await client
    .readContract({ address: info.token, abi: ierc20MetadataAbi, functionName: "symbol" })
    .catch(() => null);
  return {
    address,
    index,
    pool: info.pool,
    token: info.token,
    adapter: info.adapter,
    tier: TIERS[info.tier] ?? "guarded",
    creator: info.creator,
    createdAt: info.createdAt,
    symbol,
  };
}

function cachedInfo(client: PublicClient, factory: Address, address: Address, index: number) {
  const key = `${client.chain?.id ?? "?"}:${factory}:${address}`.toLowerCase();
  let entry = infoCache.get(key);
  if (!entry) {
    entry = readInfo(client, factory, address, index);
    // A failed read is retried on the next refresh instead of being cached.
    entry.catch(() => infoCache.delete(key));
    infoCache.set(key, entry);
  }
  return entry;
}

async function readLive(
  client: PublicClient,
  factory: Address,
  info: MarketInfo,
): Promise<MarketLive> {
  const market = { address: info.address, abi: perpMarketAbi } as const;
  const adapter = { address: info.adapter, abi: poolTwapAdapterAbi } as const;
  const [
    current,
    longSize,
    shortSize,
    backing,
    insurance,
    openInterestCap,
    skewCap,
    price,
    status,
    updatedAt,
    windDownOpensAt,
  ] = await Promise.all([
    client.readContract({
      address: factory,
      abi: marketFactoryAbi,
      functionName: "marketOf",
      args: [info.pool],
    }),
    client.readContract({ ...market, functionName: "longSize" }),
    client.readContract({ ...market, functionName: "shortSize" }),
    client.readContract({ ...market, functionName: "backing" }),
    client.readContract({ ...market, functionName: "insurance" }),
    client.readContract({ ...market, functionName: "openInterestCap" }),
    client.readContract({ ...market, functionName: "skewCap" }),
    client.readContract({ ...adapter, functionName: "lastPrice" }),
    client.readContract({ ...adapter, functionName: "status" }),
    client.readContract({ ...adapter, functionName: "lastUpdatedAt" }),
    client.readContract({ ...market, functionName: "closeExpiredOpensAt" }),
  ]);
  const skew = longSize - shortSize;
  return {
    active: current.toLowerCase() === info.address.toLowerCase(),
    price,
    priceTime: updatedAt,
    priceStatus: priceStatusOf(status),
    longSize,
    shortSize,
    longOpenInterest: notionalUsdc(longSize, price),
    shortOpenInterest: notionalUsdc(shortSize, price),
    skewNotional: notionalUsdc(skew < 0n ? -skew : skew, price),
    skewSide: skew > 0n ? "long" : skew < 0n ? "short" : null,
    skewCap,
    openInterestCap,
    vaultSize: backing,
    insurance,
    windDownOpensAt: windDownFrom(windDownOpensAt),
  };
}

export type ListedMarket =
  { ok: true; info: MarketInfo } | { ok: false; address: Address; index: number };

/**
 * Every market the factory has launched, newest first, with its launch details. A market whose
 * details cannot be read comes back as `{ ok: false }`.
 */
export async function listMarkets(client: PublicClient, factory: Address): Promise<ListedMarket[]> {
  const count = await client.readContract({
    address: factory,
    abi: marketFactoryAbi,
    functionName: "marketCount",
  });
  const indexes = Array.from({ length: Number(count) }, (_, i) => Number(count) - 1 - i);
  const addresses = await Promise.all(
    indexes.map((i) =>
      client.readContract({
        address: factory,
        abi: marketFactoryAbi,
        functionName: "marketAt",
        args: [BigInt(i)],
      }),
    ),
  );
  return Promise.all(
    addresses.map(async (address, n): Promise<ListedMarket> => {
      const index = indexes[n]!;
      try {
        return { ok: true, info: await cachedInfo(client, factory, address, index) };
      } catch {
        return { ok: false, address, index };
      }
    }),
  );
}

/**
 * Every market the factory has launched, newest first, with its live figures. A market that
 * cannot be read comes back as `{ ok: false }` so one broken market never hides the others.
 */
export async function readMarkets(client: PublicClient, factory: Address): Promise<MarketRow[]> {
  const listed = await listMarkets(client, factory);
  return Promise.all(
    listed.map(async (entry): Promise<MarketRow> => {
      if (!entry.ok) return entry;
      try {
        const live = await readLive(client, factory, entry.info);
        return { ok: true, ...entry.info, ...live };
      } catch {
        return { ok: false, address: entry.info.address, index: entry.info.index };
      }
    }),
  );
}

/** The contracts' PriceStatus enum value as the app names it. */
export function priceStatusOf(value: number): PriceStatus {
  return PRICE_STATUSES[value] ?? "paused";
}

/** Share of the open-interest cap the larger side uses, in basis points; null without a cap. */
export function capUseBps(
  row: Pick<MarketLive, "longOpenInterest" | "shortOpenInterest" | "openInterestCap">,
): bigint | null {
  if (row.openInterestCap === 0n) return null;
  const larger =
    row.longOpenInterest > row.shortOpenInterest ? row.longOpenInterest : row.shortOpenInterest;
  return (larger * 10_000n) / row.openInterestCap;
}
