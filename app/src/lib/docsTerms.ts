/**
 * The fixed rules the docs page quotes, as the contracts define them. Tier numbers are not here:
 * the docs read those from `MarketFactory.tierParams`. test/integration/docs.int.test.ts checks
 * every value the contracts expose against a deployment.
 */
import { formatBps, formatUsdc } from "./format";
import { LIQUIDATION_TERMS } from "./windDown";

export const DOCS_TERMS = {
  /** Mark price: the pool's time-weighted average over this many seconds. */
  markWindow: 1_800n,
  /** Entry reference: the pool's average over this many seconds. */
  entryWindow: 300n,
  /** Opens need the mark within this of the entry reference. */
  entryBandBps: 200n,
  /** No tier's per-update move cap can be outside these. */
  minMoveCapBps: 50n,
  maxMoveCapBps: 1_000n,
  /** At most one accepted price update per this many seconds. */
  minUpdateInterval: 30n,
  /** The market turns close-only once its price is this old. */
  staleAfter: 600n,
  /** Liquidations pause once its price is this old. */
  pauseAfter: 3_600n,
  /** Trading fee on every open and close, of the traded notional. */
  tradingFeeBps: 6n,
  /** Where a trading fee goes, in basis points; insurance's share only until it is full. */
  feeSplitBps: { vault: 5_000n, insurance: 2_000n, treasury: 2_000n, creator: 1_000n },
  /** Insurance takes its share of fees until it holds this share of open interest. */
  insuranceTargetBps: 500n,
  /** Smallest position, in USDC of notional. */
  minPositionNotional: 10_000_000n,
  /** Vault withdrawals: the wait after a request, then how long it can be taken. */
  withdrawalCooldown: 86_400n,
  withdrawalWindow: 172_800n,
  /** From the start of a wind-down until anyone can close what is left. */
  windDownPeriod: 604_800n,
  /** A pool's price history must cover this many seconds. */
  historyWindow: 1_800n,
  /** Smallest tick spacing a pool may have. */
  minTickSpacing: 10,
  liquidation: LIQUIDATION_TERMS,
  /** The demo networks' test dollar faucet: this much per claim, once per this many seconds. */
  testFaucetAmount: 25_000_000_000n,
  testFaucetCooldown: 86_400n,
  /** Most test dollars a test-token launch takes into its pool; the token's whole supply. */
  testLaunchAmount: 21_000_000_000n,
  testTokenSupply: 1_000_000n * 10n ** 18n,
} as const;

/** A percentage without trailing zeros, e.g. 200n -> "2%", 6n -> "0.06%", 50n -> "0.5%". */
export function percent(bps: bigint): string {
  return formatBps(bps)
    .replace(/(\.\d*?)0+%$/, "$1%")
    .replace(/\.%$/, "%");
}

/** A margin-token amount without trailing zero cents, e.g. 10_000_000n -> "10". */
export function wholeAmount(units: bigint): string {
  return formatUsdc(units).replace(/\.00$/, "");
}

/** A whole margin-token amount in words, named by `symbol`, e.g. 10_000_000n -> "10 USDG". */
export function usdc(units: bigint, symbol: string): string {
  return `${wholeAmount(units)} ${symbol}`;
}

/** A span of time in words: days from three days up, hours from two hours, else minutes. */
export function span(seconds: bigint): string {
  const s = Number(seconds);
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (s >= 3 * 86_400 && s % 86_400 === 0) return plural(s / 86_400, "day");
  if (s >= 2 * 3_600 && s % 3_600 === 0) return plural(s / 3_600, "hour");
  if (s >= 60 && s % 60 === 0) return plural(s / 60, "minute");
  return plural(s, "second");
}
