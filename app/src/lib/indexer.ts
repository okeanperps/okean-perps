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

/**
 * The live activity feed, `/v1/activity`: launches, trades and liquidations across every market,
 * newest first. The field names here are the one place the app spells this route's answer.
 */
interface ActivityBase {
  market: Address;
  block: number;
  time: Time;
  txHash: Hash;
  logIndex: number;
}

export interface LaunchActivity extends ActivityBase {
  kind: "launch";
  token: Address;
  pool: Address;
  tier: Tier;
  creator: Address;
}

export interface TradeActivity extends ActivityBase {
  kind: "trade";
  account: Address;
  /** Signed: positive buys, negative sells. */
  sizeDelta: Size;
  price: Price;
  notional: Usdc;
}

export interface LiquidationActivity extends ActivityBase {
  kind: "liquidation";
  account: Address;
  liquidator: Address;
  /** Signed like the position it closed. */
  sizeClosed: Size;
  price: Price;
  /** The liquidation fee; the parts paid out of it as bounties follow. */
  fee?: Usdc | null;
  bounty?: Usdc;
  insuranceBounty?: Usdc;
}

/** A rune item: the rune it is about; its market is null until the rune's market opens. */
interface RuneActivityBase {
  block: number;
  time: Time;
  txHash: Hash;
  logIndex: number;
  runeId: number;
  /** The rune's name with spacers, e.g. OKEAN•PERPS. */
  name: string;
  symbol: string;
}

/** A rune etched. */
export interface EtchActivity extends RuneActivityBase {
  kind: "etch";
  market: null;
  etcher: Address;
  token: Address;
  pool: Address;
}

/** The mint that took a rune to its cap. */
export interface MintOutActivity extends RuneActivityBase {
  kind: "mintOut";
  market: null;
  minter: Address;
  /** The rune's mint cap, now reached. */
  mints: string;
}

/** A rune's perp market opened. */
export interface PerpOpenActivity extends RuneActivityBase {
  kind: "perpOpen";
  market: Address;
  pool: Address;
}

export type RuneActivity = EtchActivity | MintOutActivity | PerpOpenActivity;

export type ActivityItem = LaunchActivity | TradeActivity | LiquidationActivity | RuneActivity;

/** Whether `item` is about a rune rather than a market. */
export function isRuneActivity(item: ActivityItem): item is RuneActivity {
  return item.kind === "etch" || item.kind === "mintOut" || item.kind === "perpOpen";
}

/** A rune of the rune launcher, as the indexer reports it (testnets). */
export interface IndexedRune {
  id: number;
  name: string;
  symbol: string;
  token: Address;
  pool: Address;
  etcher: Address;
  terms: {
    amountPerMint: string;
    mintPrice: Usdc;
    mintCap: string;
    mintStart: Time;
    mintEnd: Time;
    premineBps: number;
    /** "0": no limit per wallet. */
    maxMintsPerWallet: string;
  };
  mints: string;
  minters: number;
  status: "minting" | "mintedOut" | "sealed" | "open" | "failed";
  opensAt: Time | null;
  market: Address | null;
  etched: { block: number; time: Time; txHash: Hash; logIndex: number };
}

export interface RunesPage extends Meta {
  /** Null on a chain without a rune launcher. */
  launcher: Address | null;
  runes: IndexedRune[];
  next: string | null;
}

/** Runes on `network`, newest first, a page at a time. */
export function getRunes(
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
  before: string | null = null,
  limit = 50,
) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (before) query.set("before", before);
  return fetchIndexer<RunesPage>(`/runes?${query}`, signal, network);
}

export interface ActivityPage extends Meta {
  activity: ActivityItem[];
  /** Pass as `before` for the next, older page; null at the end. */
  next: string | null;
}

export const ACTIVITY_LIMIT = 12;

/** The latest launches, trades and liquidations on `network`, newest first. */
export function getActivity(
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
  before: string | null = null,
  limit = ACTIVITY_LIMIT,
) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (before) query.set("before", before);
  return fetchIndexer<ActivityPage>(`/activity?${query}`, signal, network);
}

/** Where a market's trading fees went, in margin-token units: in all and in the last 24 h. */
export interface FeeSplit {
  toVault: Usdc;
  toInsurance: Usdc;
  toTreasury: Usdc;
  toCreator: Usdc;
}

export interface EarningsFigures extends FeeSplit {
  creatorClaimed: Usdc;
  creatorUnclaimed: Usdc;
  last24h: FeeSplit;
}

export interface MarketEarnings extends EarningsFigures {
  market: Address;
  token: Address;
  creator: Address;
}

export interface Earnings extends Meta {
  totals: EarningsFigures;
  /** Largest creator share first. */
  markets: MarketEarnings[];
}

/** Fee earnings across every market on `network`. */
export function getEarnings(signal?: AbortSignal, network: NetworkKey = DEFAULT_NETWORK) {
  return fetchIndexer<Earnings>("/earnings", signal, network);
}

/** One market's fee earnings. */
export async function getMarketEarnings(
  market: Address,
  signal?: AbortSignal,
  network: NetworkKey = DEFAULT_NETWORK,
): Promise<MarketEarnings> {
  const answer = await fetchIndexer<{ earnings: MarketEarnings } & Meta>(
    `/markets/${market.toLowerCase()}/earnings`,
    signal,
    network,
  );
  return answer.earnings;
}
