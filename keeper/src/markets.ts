import type {Address} from "viem";
import {marketFactoryAbi, perpMarketAbi, priceAdapterAbi} from "./abi/index.js";
import type {KeeperContext} from "./context.js";

/** What the keeper knows about one market. */
export interface MarketState {
  address: Address;
  /** Pinned price adapter, read on the market's first pass. */
  adapter: Address | undefined;
  minUpdateInterval: bigint | undefined;
  /** First block whose events matter: the deploy block. */
  firstBlock: bigint;
  /** Last block whose PositionChanged events have been read. */
  scannedTo: bigint;
  /** Latest position size per account, from the market's events. */
  sizes: Map<Address, bigint>;
  /** Whether price_paused has been logged for the current pause. */
  paused: boolean;
  /** When closeExpired opens; zero until the market's wind-down has started. */
  closeExpiredOpensAt: bigint;
  /**
   * Whether the account list has caught up with the chain once. Until then the market gets
   * price pushes only: liquidations, funding settles and expired closes need every account.
   */
  scanDone: boolean;
  /** When the background scan of this market started (ms), and last logged its progress. */
  scanStartedAt: number;
  scanLoggedAt: number;
}

export function newMarket(address: Address, firstBlock: bigint): MarketState {
  return {
    address,
    adapter: undefined,
    minUpdateInterval: undefined,
    firstBlock,
    scannedTo: firstBlock - 1n,
    sizes: new Map(),
    paused: false,
    closeExpiredOpensAt: 0n,
    scanDone: false,
    scanStartedAt: 0,
    scanLoggedAt: 0,
  };
}

/**
 * Starts `market` from saved progress: its accounts as they were at `scannedTo`, read again from
 * `reorgOverlap` blocks before it, so a block reorganised since is corrected.
 */
export function restoreMarket(
  market: MarketState,
  saved: {scannedTo: bigint; sizes: Map<Address, bigint>},
  reorgOverlap: bigint,
): void {
  const from = saved.scannedTo - reorgOverlap;
  market.scannedTo = from < market.firstBlock - 1n ? market.firstBlock - 1n : from;
  market.sizes = new Map(saved.sizes);
}

/** Applies PositionChanged logs, in block and log order, to the account list. */
function applyLogs(
  market: MarketState,
  logs: {blockNumber: bigint; logIndex: number; args: {account: Address; newSize: bigint}}[],
): void {
  logs.sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
  for (const entry of logs) {
    const {account, newSize} = entry.args;
    if (newSize === 0n) market.sizes.delete(account);
    else market.sizes.set(account, newSize);
  }
}

/**
 * Reads one range of the market's PositionChanged events, from just after `scannedTo` up to at
 * most `logRange` blocks and never past `latest`, with no retry: the background scan paces and
 * backs off on its own. Returns the new `scannedTo`.
 */
export async function scanOneRange(
  ctx: KeeperContext,
  market: MarketState,
  latest: bigint,
): Promise<bigint> {
  const from = market.scannedTo + 1n < market.firstBlock ? market.firstBlock : market.scannedTo + 1n;
  if (from > latest) return market.scannedTo;
  const to = from + ctx.config.logRange - 1n < latest ? from + ctx.config.logRange - 1n : latest;
  const logs = await ctx.publicClient.getContractEvents({
    address: market.address,
    abi: perpMarketAbi,
    eventName: "PositionChanged",
    fromBlock: from,
    toBlock: to,
    strict: true,
  });
  applyLogs(market, logs);
  market.scannedTo = to;
  return to;
}

/**
 * Adds markets the factory has listed since the last pass. Replaced markets stay listed, and
 * stay watched, since they can still hold positions.
 */
export async function discoverMarkets(
  ctx: KeeperContext,
  factory: Address,
  markets: MarketState[],
  firstBlock: bigint,
): Promise<MarketState[]> {
  const count = await ctx.read(() =>
    ctx.publicClient.readContract({address: factory, abi: marketFactoryAbi, functionName: "marketCount"}),
  );
  const added: MarketState[] = [];
  for (let i = BigInt(markets.length); i < count; i++) {
    const address = await ctx.read(() =>
      ctx.publicClient.readContract({
        address: factory,
        abi: marketFactoryAbi,
        functionName: "marketAt",
        args: [i],
      }),
    );
    const market = newMarket(address, firstBlock);
    markets.push(market);
    added.push(market);
    ctx.log.info("market_added", {market: address, index: i});
  }
  return added;
}

/** Reads the market's adapter and its update interval once; both are fixed at creation. */
export async function loadAdapter(ctx: KeeperContext, market: MarketState): Promise<Address> {
  if (market.adapter !== undefined && market.minUpdateInterval !== undefined) return market.adapter;
  const adapter = await ctx.read(() =>
    ctx.publicClient.readContract({address: market.address, abi: perpMarketAbi, functionName: "adapter"}),
  );
  market.minUpdateInterval = await ctx.read(() =>
    ctx.publicClient.readContract({address: adapter, abi: priceAdapterAbi, functionName: "minUpdateInterval"}),
  );
  market.adapter = adapter;
  return adapter;
}

/**
 * Brings the account list up to `latest` from PositionChanged, which every trade, close and
 * liquidation emits. The last `reorgOverlap` blocks are read again each pass, in order, so a
 * reorganised block is corrected; reading in block ranges keeps each request within RPC limits.
 */
export async function scanAccounts(
  ctx: KeeperContext,
  market: MarketState,
  latest: bigint,
): Promise<void> {
  const {logRange, reorgOverlap} = ctx.config;
  let from = market.scannedTo + 1n - reorgOverlap;
  if (from < market.firstBlock) from = market.firstBlock;
  while (from <= latest) {
    const to = from + logRange - 1n < latest ? from + logRange - 1n : latest;
    const logs = await ctx.read(() =>
      ctx.publicClient.getContractEvents({
        address: market.address,
        abi: perpMarketAbi,
        eventName: "PositionChanged",
        fromBlock: from,
        toBlock: to,
        strict: true,
      }),
    );
    applyLogs(market, logs);
    market.scannedTo = to;
    from = to + 1n;
  }
}

/** Accounts holding a position, as far as the events show. */
export function openAccounts(market: MarketState): Address[] {
  return [...market.sizes.keys()];
}
