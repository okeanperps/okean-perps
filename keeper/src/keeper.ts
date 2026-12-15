import type {Address, Block} from "viem";
import {priceAdapterAbi} from "./abi/index.js";
import {closeExpiredPositions} from "./actions/expire.js";
import {liquidateAccounts} from "./actions/liquidate.js";
import {pushPriceIfDue} from "./actions/price.js";
import {settleFunding} from "./actions/funding.js";
import {advanceRunes, newRuneState} from "./actions/runes.js";
import type {KeeperContext} from "./context.js";
import {discoverMarkets, loadAdapter, type MarketState, scanAccounts} from "./markets.js";
import {describeError} from "./retry.js";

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
  ) {}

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
      await discoverMarkets(ctx, this.factory, this.markets, this.deployBlock);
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
    await scanAccounts(ctx, market, block.number);

    if (await pushPriceIfDue(ctx, market, adapter, block.timestamp)) summary.pricePushes++;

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

    // Liquidations come first: an account below maintenance pays its fee before any expired
    // close, which charges none.
    const liquidated = await liquidateAccounts(ctx, market);
    summary.liquidations += liquidated.length;

    const expired = await closeExpiredPositions(ctx, market, block.timestamp);
    summary.expiredCloses += expired.length;

    const settled = await settleFunding(ctx, market, new Set(liquidated));
    summary.fundingSettles += settled.length;
  }
}
