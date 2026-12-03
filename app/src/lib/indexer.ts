/**
 * Client for the indexer's read-only API (indexer/API.md). History and overview only: nothing
 * that decides money is read from here, and every page keeps working when it is down.
 */
import { env } from "./env";

export type Address = `0x${string}`;
export type Hash = `0x${string}`;
/** USDC units, 6 decimals, as a decimal string. */
export type Usdc = string;
/** Token units, 18 decimals, signed, as a decimal string. */
export type Size = string;
/** USDC per whole token, 18 decimals, as a decimal string. */
export type Price = string;
/** 18 decimals, 1e18 = 1, as a decimal string. */
export type Ratio = string;
/** Unix seconds, UTC. */
export type Time = number;

export type Tier = "guarded" | "standard";
export type PriceStatus = "live" | "closeOnly" | "paused";

export interface Meta {
  indexedBlock: number;
  indexedTime: Time;
}

export interface EventRef {
  block: number;
  time: Time;
  tx: Hash;
  logIndex: number;
}

export interface MarketStats {
  price: Price;
  priceTime: Time;
  priceStatus: PriceStatus;
  priceChange24h: Ratio | null;
  longSize: Size;
  shortSize: Size;
  longOpenInterest: Usdc;
  shortOpenInterest: Usdc;
  openInterestCap: Usdc;
  skew: Size;
  skewNotional: Usdc;
  skewCap: Usdc;
  fundingRatePerHour: Ratio | null;
  volume24h: Usdc;
  trades24h: number;
  vaultSize: Usdc;
  creatorStake: Usdc;
  liquidity: Usdc;
  shareValue: Ratio;
  insurance: Usdc;
  insuranceTarget: Usdc;
  badDebt: Usdc;
  haircutRatio: Ratio;
  asOf: Time;
}

export interface IndexedMarket {
  address: Address;
  pool: Address;
  token: Address;
  adapter: Address;
  tier: Tier;
  creator: Address;
  maxOpenInterest: Usdc;
  createdAt: Time;
  created: EventRef;
  replacedBy: Address | null;
  active: boolean;
  stats: MarketStats;
}

export type AccountEventType =
  | "trade"
  | "liquidation"
  | "funding"
  | "marginDeposit"
  | "marginWithdraw"
  | "lpDeposit"
  | "lpWithdrawRequest"
  | "lpWithdraw"
  | "haircut"
  | "badDebt";

export interface AccountEvent extends EventRef {
  market: Address;
  type: AccountEventType;
  /** The event's fields, in the units above. */
  data: Record<string, string | number | boolean>;
}

export interface VaultPoint {
  time: Time;
  vaultSize: Usdc;
  creatorStake: Usdc;
  liquidity: Usdc;
  /** Same 6 decimals as USDC. */
  totalShares: string;
  /** USDC per share, 1e18 = 1 USDC. */
  shareValue: Ratio;
  insurance: Usdc;
  badDebt: Usdc;
}

export type VaultInterval = "1h" | "1d";

export interface Page {
  nextCursor: string | null;
}

/** Thrown when the indexer is not configured, unreachable, slow, or answers with an error. */
export class IndexerUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "IndexerUnavailableError";
  }
}

export const INDEXER_TIMEOUT_MS = 4_000;

export function indexerConfigured(): boolean {
  return env.indexerUrl !== undefined;
}

/** GET `/v1{path}` with a timeout. Any failure becomes IndexerUnavailableError. */
export async function fetchIndexer<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!env.indexerUrl) throw new IndexerUnavailableError("No indexer configured.");
  const timeout = AbortSignal.timeout(INDEXER_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(`${env.indexerUrl}/v1${path}`, {
      signal: combined,
      headers: { accept: "application/json" },
    });
  } catch (error) {
    throw new IndexerUnavailableError("The indexer did not answer.", { cause: error });
  }
  if (!response.ok) {
    throw new IndexerUnavailableError(`The indexer answered ${response.status}.`);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new IndexerUnavailableError("The indexer sent an unreadable answer.", { cause: error });
  }
}

/** One page of an account's history across all markets, newest first. */
export function getAccountHistory(account: Address, cursor: string | null, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  return fetchIndexer<{ events: AccountEvent[] } & Page & Meta>(
    `/accounts/${account.toLowerCase()}/history?${query}`,
    signal,
  );
}

/** Every market the indexer knows, active and replaced. */
export function getIndexedMarkets(signal?: AbortSignal) {
  return fetchIndexer<{ markets: IndexedMarket[] } & Meta>("/markets", signal);
}

/** A vault's snapshots from `from` (UTC seconds) to now, the last one in each interval. */
export function getVaultHistory(
  market: Address,
  interval: VaultInterval,
  from: number,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ interval, from: String(from) });
  return fetchIndexer<{ interval: VaultInterval; points: VaultPoint[] } & Meta>(
    `/markets/${market.toLowerCase()}/vault/history?${query}`,
    signal,
  );
}
