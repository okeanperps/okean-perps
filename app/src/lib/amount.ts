import { USDC_DECIMALS } from "./format";
import { currentMarginSymbol } from "./marginToken";

export type ParsedAmount = { ok: true; value: bigint } | { ok: false; message: string };

/**
 * A typed amount to integer units of `decimals`. Accepts digits with an optional point and
 * thousands commas; never goes through floating point. `unit` names it in messages.
 */
export function parseAmountInput(
  text: string,
  decimals: number,
  unit: string,
  max?: bigint,
): ParsedAmount {
  const clean = text.trim().replace(/,/g, "");
  if (clean === "") return { ok: false, message: "Enter an amount." };
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    return { ok: false, message: "Enter a number, such as 250 or 12.5." };
  }
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) {
    // A token symbol takes "has"; a plural such as "Shares" or "Sizes" takes "have".
    const has = /s$/.test(unit) ? `${unit} have` : `${unit} has`;
    return { ok: false, message: `${has} at most ${decimals} decimal places.` };
  }
  const value =
    BigInt(match[1] || "0") * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0") || "0");
  if (value === 0n) return { ok: false, message: "Enter an amount above zero." };
  if (max !== undefined && value > max)
    return { ok: false, message: "That is more than available." };
  return { ok: true, value };
}

/**
 * A typed margin-token amount to units, named in messages by `unit` (the token's symbol, as read from the chain). Vault
 * shares share the margin token's decimals, so they parse here too.
 */
export function parseUsdcInput(
  text: string,
  max?: bigint,
  unit: string = currentMarginSymbol(),
): ParsedAmount {
  return parseAmountInput(text, USDC_DECIMALS, unit, max);
}

/** Integer units back to a plain input string, e.g. 12500000n, 6 -> "12.5". */
export function unitsToInput(units: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const fraction = (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${units / scale}${fraction ? `.${fraction}` : ""}`;
}

/** USDC units back to a plain input string, e.g. 12500000n -> "12.5". */
export function usdcToInput(units: bigint): string {
  return unitsToInput(units, USDC_DECIMALS);
}
