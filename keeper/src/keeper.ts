import type {Address, Block} from "viem";
import {priceAdapterAbi} from "./abi/index.js";
import {closeExpiredPositions} from "./actions/expire.js";
import {liquidateAccounts} from "./actions/liquidate.js";
import {pushPriceIfDue} from "./actions/price.js";
import {settleFunding} from "./actions/funding.js";
import {advanceRunes, newRuneState} from "./actions/runes.js";
import type {KeeperContext} from "./context.js";
import {
  discoverMarkets,
  loadAdapter,
  type MarketState,
  restoreMarket,
  scanAccounts,
  scanOneRange,
} from "./markets.js";
import {classify, describeError, sleep} from "./retry.js";
import {saveScanCache, type SavedScan} from "./scanCache.js";

/** How often a market's background scan logs its progress. */
const SCAN_PROGRESS_MS = 30_000;
/** Backoff of the background scan after an RPC refusal, doubling from the first to the last. */
const SCAN_BACKOFF_MIN_MS = 2_000;
const SCAN_BACKOFF_MAX_MS = 60_000;
/** Least time between two writes of the scan cache while scans run. */
const CACHE_SAVE_MS = 30_000;

/** The account scan's settings: its pace and where its progress is kept. */
export interface ScanOptions {
  /** Pause between two background scan requests, in ms. */
  pauseMs: number;
  /** Progress saved by an earlier run, by market (lowercase address). */
  saved?: Map<string, SavedScan> | undefined;
  /** Where progress is saved; nothing is saved without one. */
  cacheFile?: string | undefined;
  chainId?: number;
  /** Clock in ms, for tests. */
  now?: () => number;
}

/** PriceStatus.Paused in the contracts: liquidations stop, and the keeper closes nothing. */
const PRICE_PAUSED = 2;

export interface PassSummary {
  block: bigint;
  markets: number;
  pricePushes: number;
  liquidations: number;
  expiredCloses: number;
  fundingSettles: number;
  failedMarkets: number;
  /** Runes sealed, and rune markets opened, in this pass (testnets with a rune launcher). */
  runesSealed: number;
  runeMarketsOpened: number;
}

/**
 * One keeper over every market of one factory. `runOnce` is a full pass; each market runs in
 * its own try/catch, so one market failing never stops the others.
 */
export class Keeper {
  readonly markets: MarketState[] = [];
  private readonly runes = newRuneState();

  constructor(
    private readonly ctx: KeeperContext,
    private readonly factory: Address,
    private readonly deployBlock: bigint,
    /** The rune launcher, on a testnet that has one. */
    private readonly runeLauncher?: Address,
    private readonly scan: ScanOptions = {pauseMs: 0},
  ) {}

  private readonly now = (): number => (this.scan.now ?? Date.now)();
  /** No background scan request before this time (ms): set after an RPC refusal. */
  private scanResumeAt = 0;
  private scanBackoffMs = 0;
  private savedAt = 0;
  private dirty = false;

  async runOnce(): Promise<PassSummary> {
    const {ctx} = this;
    const block = await ctx.read(() => ctx.publicClient.getBlock({blockTag: "latest"}));
    const summary: PassSummary = {
      block: block.number,
      markets: 0,
      pricePushes: 0,
      liquidations: 0,
      expiredCloses: 0,
      fundingSettles: 0,
      failedMarkets: 0,
      runesSealed: 0,
      runeMarketsOpened: 0,
    };

    try {
      const added = await discoverMarkets(ctx, this.factory, this.markets, this.deployBlock);
      for (const market of added) {
        const saved = this.scan.saved?.get(market.address.toLowerCase());
        if (saved !== undefined) {
          restoreMarket(market, saved, ctx.config.reorgOverlap);
          ctx.log.info("market_scan_resumed", {market: market.address, from: market.scannedTo + 1n});
        }
      }
    } catch (err) {
      ctx.log.error("discovery_error", {factory: this.factory, reason: describeError(err)});
    }

    for (const market of this.markets) {
      summary.markets++;
      try {
        await this.runMarket(market, block, summary);
      } catch (err) {
        summary.failedMarkets++;
        ctx.log.error("market_error", {market: market.address, reason: describeError(err)});
      }
    }

    // After the markets: a rune market opened here is watched from the next pass.
    if (this.runeLauncher !== undefined) {
      try {
        const done = await advanceRunes(ctx, this.runeLauncher, this.runes, block.timestamp);
        summary.runesSealed = done.sealed.length;
        summary.runeMarketsOpened = done.opened.length;
      } catch (err) {
        ctx.log.error("rune_error", {launcher: this.runeLauncher, reason: describeError(err)});
      }
    }

    ctx.log.info("pass_done", {...summary});
    return summary;
  }

  private async runMarket(
    market: MarketState,
    block: Block<bigint, false, "latest">,
    summary: PassSummary,
  ): Promise<void> {
    const {ctx} = this;
    const adapter = await loadAdapter(ctx, market);

    // The price first: a market whose accounts are still being read must not go close-only.
    if (await pushPriceIfDue(ctx, market, adapter, block.timestamp)) summary.pricePushes++;

    // A market whose accounts are caught up, or at most one range behind (as after a restart
    // from the cache), reads them here; a longer scan runs in the background between passes.
    if (market.scanDone || block.number - market.scannedTo <= ctx.config.logRange) {
      await scanAccounts(ctx, market, block.number);
      if (!market.scanDone) this.finishScan(market);
      this.dirty = true;
    }

    const status = await ctx.read(() =>
      ctx.publicClient.readContract({address: adapter, abi: priceAdapterAbi, functionName: "status"}),
    );
    if (status === PRICE_PAUSED) {
      if (!market.paused) ctx.log.warn("price_paused", {market: market.address, adapter});
      market.paused = true;
      return;
    }
    if (market.paused) ctx.log.info("price_resumed", {market: market.address, adapter});
    market.paused = false;

    // Every account is needed to act on any: the rest waits for the market's scan.
    if (!market.scanDone) return;

    // Liquidations come first: an account below maintenance pays its fee before any expired
    // close, which charges none.
    const liquidated = await liquidateAccounts(ctx, market);
    summary.liquidations += liquidated.length;

    const expired = await closeExpiredPositions(ctx, market, block.timestamp);
    summary.expiredCloses += expired.length;

    const settled = await settleFunding(ctx, market, new Set(liquidated));
    summary.fundingSettles += settled.length;
  }

  private finishScan(market: MarketState): void {
    market.scanDone = true;
    this.ctx.log.info("market_scan_done", {
      market: market.address,
      block: market.scannedTo,
      accounts: market.sizes.size,
      seconds: market.scanStartedAt === 0 ? 0 : Math.round((this.now() - market.scanStartedAt) / 1000),
    });
  }

  /** Whether any market's accounts are still being read. */
  scanning(): boolean {
    return this.markets.some((m) => !m.scanDone);
  }

  /**
   * The time between passes: reads markets' accounts in the background until `ms` have passed,
   * one range per request with the scan's pause between, then waits out the rest. A pass never
   * waits for it. An RPC refusal (such as a rate limit) stops it for a backoff that doubles up
   * to a minute, and is logged once as scan_backoff, never as a market error.
   */
  async idle(ms: number): Promise<void> {
    const end = this.now() + ms;
    await this.scanUntil(end);
    this.saveIfDue(false);
    const left = end - this.now();
    if (left > 0) await sleep(left);
  }

  /** Background scan requests until `end` (ms), or until every market has caught up. */
  async scanUntil(end: number): Promise<void> {
    const {ctx} = this;
    if (!this.scanning() || this.now() < this.scanResumeAt) return;
    let head: bigint;
    try {
      head = await ctx.publicClient.getBlockNumber({cacheTime: 0});
    } catch (err) {
      this.backOff(err);
      return;
    }
    for (const market of this.markets) {
      if (market.scanDone) continue;
      if (market.scanStartedAt === 0) market.scanStartedAt = market.scanLoggedAt = this.now();
      while (!market.scanDone) {
        if (this.now() >= end) return;
        try {
          await scanOneRange(ctx, market, head);
        } catch (err) {
          if (classify(err) === "rpc") {
            this.backOff(err);
            return;
          }
          // Not the RPC's refusal: this market waits for the next gap, the others go on.
          ctx.log.warn("market_scan_error", {market: market.address, reason: describeError(err)});
          break;
        }
        this.scanBackoffMs = 0;
        this.dirty = true;
        if (market.scannedTo >= head) {
          this.finishScan(market);
          this.saveIfDue(true);
          break;
        }
        if (this.now() - market.scanLoggedAt >= SCAN_PROGRESS_MS) {
          market.scanLoggedAt = this.now();
          ctx.log.info("market_scan_progress", {
            market: market.address,
            scannedTo: market.scannedTo,
            head,
            accounts: market.sizes.size,
          });
          this.saveIfDue(false);
        }
        if (this.scan.pauseMs > 0) await sleep(this.scan.pauseMs);
      }
    }
  }

  private backOff(err: unknown): void {
    this.scanBackoffMs =
      this.scanBackoffMs === 0 ? SCAN_BACKOFF_MIN_MS : Math.min(this.scanBackoffMs * 2, SCAN_BACKOFF_MAX_MS);
    this.scanResumeAt = this.now() + this.scanBackoffMs;
    this.ctx.log.warn("scan_backoff", {delayMs: this.scanBackoffMs, reason: describeError(err)});
  }

  /**
   * Writes the scan cache when something changed and it is due (or `force`). A failed write is
   * logged and the keeper carries on.
   */
  saveIfDue(force: boolean): void {
    const {cacheFile, chainId} = this.scan;
    if (cacheFile === undefined || chainId === undefined || !this.dirty) return;
    if (!force && this.now() - this.savedAt < CACHE_SAVE_MS) return;
    try {
      saveScanCache(cacheFile, chainId, this.factory, this.markets);
      this.savedAt = this.now();
      this.dirty = false;
    } catch (err) {
      this.ctx.log.warn("scan_cache_error", {reason: describeError(err)});
    }
  }
}
