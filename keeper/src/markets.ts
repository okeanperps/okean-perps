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
  };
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
    logs.sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? a.logIndex - b.logIndex
        : a.blockNumber < b.blockNumber
          ? -1
          : 1,
    );
    for (const entry of logs) {
      const {account, newSize} = entry.args;
      if (newSize === 0n) market.sizes.delete(account);
      else market.sizes.set(account, newSize);
    }
    market.scannedTo = to;
    from = to + 1n;
  }
}

/** Accounts holding a position, as far as the events show. */
export function openAccounts(market: MarketState): Address[] {
  return [...market.sizes.keys()];
}
