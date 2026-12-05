/**
 * Client for the indexer's read-only API (indexer/API.md). History and overview only: nothing
 * that decides money is read from here, and every page keeps working when it is down.
 */
import { env } from "./env";
import { DEFAULT_NETWORK, type NetworkKey } from "./network";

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
/** Vault shares, 6 decimals: the first deposit mints one share per USDC unit. */
export type Shares = string;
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
  /** Null only before the market's state was first read. */
  stats: MarketStats | null;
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
  totalShares: Shares;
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

/** `network`'s indexer, if the build names one. Each indexer follows one chain. */
function indexerUrl(network: NetworkKey): string | undefined {
  return env[network]?.indexerUrl;
}

export function indexerConfigured(network: NetworkKey = DEFAULT_NETWORK): boolean {
  return indexerUrl(network) !== undefined;
}

/** GET `/v1{path}` from `network`'s indexer with a timeout. Any failure becomes IndexerUnavailableError. */
export async function fetchIndexer<T>(
  path: string,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
): Promise<T> {
  const base = indexerUrl(network);
  if (!base) throw new IndexerUnavailableError("No indexer configured.");
  const timeout = AbortSignal.timeout(INDEXER_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(`${base}/v1${path}`, {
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
export function getAccountHistory(
  account: Address,
  cursor: string | null,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
) {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  return fetchIndexer<{ events: AccountEvent[] } & Page & Meta>(
    `/accounts/${account.toLowerCase()}/history?${query}`,
    signal,
    network,
  );
}

/** Every market the indexer knows, active and replaced. */
export function getIndexedMarkets(signal?: AbortSignal, network: NetworkKey = DEFAULT_NETWORK) {
  return fetchIndexer<{ markets: IndexedMarket[] } & Meta>("/markets", signal, network);
}

/** A vault's snapshots from `from` (UTC seconds) to now, the last one in each interval. */
export function getVaultHistory(
  market: Address,
  interval: VaultInterval,
  from: number,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
) {
  const query = new URLSearchParams({ interval, from: String(from) });
  return fetchIndexer<{ interval: VaultInterval; points: VaultPoint[] } & Meta>(
    `/markets/${market.toLowerCase()}/vault/history?${query}`,
    signal,
    network,
  );
}

export interface Trade extends EventRef {
  market: Address;
  account: Address;
  kind: "trade" | "liquidation";
  sizeDelta: Size;
  newSize: Size;
  entryPrice: Price;
  fillPrice: Price;
  /** |sizeDelta| x fillPrice. */
  notional: Usdc;
  /** Signed USDC. */
  realizedPnl: string;
  tradingFee: Usdc;
  skewFee: Usdc;
}

export type CandleInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export interface Candle {
  /** Bucket start, aligned to UTC. */
  time: Time;
  open: Price;
  high: Price;
  low: Price;
  close: Price;
  volume: Usdc;
  trades: number;
}

export interface Health {
  chainId: number;
  deployBlock: number;
  indexedBlock: number;
  indexedTime: Time;
  headBlock: number;
  lagBlocks: number;
  status: "syncing" | "live" | "halted";
}

/** A market's price candles, the latest 200 buckets of `interval`. */
export function getCandles(
  market: Address,
  interval: CandleInterval,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
) {
  return fetchIndexer<{ interval: CandleInterval; candles: Candle[] } & Meta>(
    `/markets/${market.toLowerCase()}/candles?interval=${interval}`,
    signal,
    network,
  );
}

/** A market's latest trades and liquidation fills, newest first. */
export function getMarketTrades(
  market: Address,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
) {
  return fetchIndexer<{ trades: Trade[] } & Page & Meta>(
    `/markets/${market.toLowerCase()}/trades?limit=25`,
    signal,
    network,
  );
}

/** One page of a market's trades, 500 at a time (the most the indexer gives), newest first. */
export function getMarketTradesPage(
  market: Address,
  cursor: string | null,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
) {
  const query = new URLSearchParams({ limit: "500" });
  if (cursor) query.set("cursor", cursor);
  return fetchIndexer<{ trades: Trade[] } & Page & Meta>(
    `/markets/${market.toLowerCase()}/trades?${query}`,
    signal,
    network,
  );
}

/** How far the indexer has read the chain. */
export function getHealth(signal?: AbortSignal, network: NetworkKey = DEFAULT_NETWORK) {
  return fetchIndexer<Health>("/health", signal, network);
}
