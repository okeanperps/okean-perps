/**
 * Display formatting for on-chain amounts. Every function takes integers as the contracts hold
 * them (bigint, with their decimals) and never goes through floating point.
 */

export const USDC_DECIMALS = 6;
export const WAD_DECIMALS = 18;

const MINUS = "−";

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Rounds |value| / 10^decimals to `dp` places, half away from zero, as [int, fraction]. */
function roundAbs(value: bigint, decimals: number, dp: number): [string, string] {
  const abs = value < 0n ? -value : value;
  let scaled: bigint;
  if (dp >= decimals) {
    scaled = abs * 10n ** BigInt(dp - decimals);
  } else {
    const divisor = 10n ** BigInt(decimals - dp);
    scaled = (abs + divisor / 2n) / divisor;
  }
  const digits = scaled.toString().padStart(dp + 1, "0");
  return [digits.slice(0, digits.length - dp), digits.slice(digits.length - dp)];
}

/** Fixed-point amount with thousands separators, e.g. 1234567n, 6, 2 -> "1.23". */
export function formatFixed(value: bigint, decimals: number, dp: number): string {
  const [intPart, frac] = roundAbs(value, decimals, dp);
  const isZero = /^0*$/.test(intPart + frac);
  const sign = value < 0n && !isZero ? MINUS : "";
  return `${sign}${group(intPart)}${dp > 0 ? `.${frac}` : ""}`;
}

/** USDC amount (6 decimals) to 2 places. */
export function formatUsdc(units: bigint): string {
  return formatFixed(units, USDC_DECIMALS, 2);
}

/** Signed USDC amount with an explicit sign, for profit and loss. */
export function formatSignedUsdc(units: bigint): string {
  const text = formatUsdc(units);
  return units > 0n && text !== "0.00" ? `+${text}` : text;
}

/**
 * Vault shares to 4 places. Shares carry USDC's 6 decimals: the first deposit gets one share per
 * USDC unit.
 */
export function formatShares(shares: bigint): string {
  return formatFixed(shares, USDC_DECIMALS, 4);
}

/** Token size (18 decimals) to 4 places. */
export function formatSize(wad: bigint): string {
  return formatFixed(wad, WAD_DECIMALS, 4);
}

/**
 * Price in USDC per token (18 decimals): 2 places from 1,000 up, 4 places from 1 up, and 5
 * significant digits below 1, so small token prices keep their precision.
 */
export function formatPrice(wad: bigint): string {
  const abs = wad < 0n ? -wad : wad;
  const one = 10n ** BigInt(WAD_DECIMALS);
  if (abs >= 1000n * one) return formatFixed(wad, WAD_DECIMALS, 2);
  if (abs >= one) return formatFixed(wad, WAD_DECIMALS, 4);
  if (abs === 0n) return formatFixed(wad, WAD_DECIMALS, 2);
  const leadingZeros = WAD_DECIMALS - abs.toString().length;
  return formatFixed(wad, WAD_DECIMALS, Math.min(WAD_DECIMALS, leadingZeros + 5));
}

/** Basis points as a percentage to 2 places, e.g. 6n -> "0.06%". */
export function formatBps(bps: bigint): string {
  return `${formatFixed(bps, 2, 2)}%`;
}

/** Signed ratio (18 decimals, 1e18 = 100%) as a percentage, e.g. 25e15 -> "+2.50%". */
export function formatSignedPercent(ratio: bigint): string {
  const text = formatFixed(ratio, WAD_DECIMALS - 2, 2);
  return `${ratio > 0n && text !== "0.00" ? "+" : ""}${text}%`;
}

/** UTC date and time from unix seconds, e.g. "2026-12-03 14:05 UTC". */
export function formatUtc(seconds: bigint | number): string {
  const iso = new Date(Number(seconds) * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Remaining time for countdowns, e.g. 90061 -> "1 d 1 h 1 m". Zero or less -> "now". */
export function formatDuration(seconds: bigint | number): string {
  let s = Number(seconds);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3_600);
  s -= h * 3_600;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  const parts: string[] = [];
  if (d) parts.push(`${d} d`);
  if (h) parts.push(`${h} h`);
  if (m) parts.push(`${m} m`);
  if (!d && !h && sec) parts.push(`${sec} s`);
  return parts.join(" ");
}

/** A ticking countdown to the second, e.g. 90061 -> "1 d 01 h 01 m 01 s". Zero or less -> "now". */
export function formatCountdown(seconds: bigint | number): string {
  let s = Number(seconds);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3_600);
  s -= h * 3_600;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  const two = (n: number) => String(n).padStart(2, "0");
  const parts = [`${two(h)} h`, `${two(m)} m`, `${two(sec)} s`];
  return (d ? [`${d} d`, ...parts] : parts).join(" ");
}

/** How long ago `time` was at `now` (both unix seconds), in its largest unit, e.g. "4 m ago". */
export function formatAgo(time: bigint | number, now: bigint | number): string {
  const s = Number(now) - Number(time);
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3_600) return `${Math.floor(s / 60)} m ago`;
  if (s < 86_400) return `${Math.floor(s / 3_600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

/** Shortened address for tight spaces, e.g. "0x1234…abcd". */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
