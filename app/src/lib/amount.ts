import { USDC_DECIMALS } from "./format";

export type ParsedAmount = { ok: true; value: bigint } | { ok: false; message: string };

/**
 * A typed USDC amount to units. Accepts digits with an optional point and up to six decimals,
 * and thousands commas; never goes through floating point. Vault shares share USDC's decimals,
 * so they parse here too, named by `unit`.
 */
export function parseUsdcInput(text: string, max?: bigint, unit = "USDC"): ParsedAmount {
  const clean = text.trim().replace(/,/g, "");
  if (clean === "") return { ok: false, message: "Enter an amount." };
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    return { ok: false, message: "Enter a number, such as 250 or 12.5." };
  }
  const fraction = match[2] ?? "";
  if (fraction.length > USDC_DECIMALS) {
    return {
      ok: false,
      message: `${unit === "USDC" ? "USDC has" : `${unit} have`} at most ${USDC_DECIMALS} decimal places.`,
    };
  }
  const value =
    BigInt(match[1] || "0") * 10n ** BigInt(USDC_DECIMALS) +
    BigInt(fraction.padEnd(USDC_DECIMALS, "0") || "0");
  if (value === 0n) return { ok: false, message: "Enter an amount above zero." };
  if (max !== undefined && value > max)
    return { ok: false, message: "That is more than available." };
  return { ok: true, value };
}

/** Units back to a plain input string, e.g. 12500000n -> "12.5". */
export function usdcToInput(units: bigint): string {
  const scale = 10n ** BigInt(USDC_DECIMALS);
  const fraction = (units % scale).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  return `${units / scale}${fraction ? `.${fraction}` : ""}`;
}
