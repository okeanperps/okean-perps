import { beforeEach, describe, expect, it } from "vitest";
import { parseUsdcInput, usdcToInput } from "@/lib/amount";
import { marginTokenRead } from "./fixtures";

// The margin token as the factory names it on testnet, as the page reads it.
beforeEach(() => {
  marginTokenRead("USDC");
});

describe("parseUsdcInput", () => {
  it("reads whole and decimal amounts exactly", () => {
    expect(parseUsdcInput("250")).toEqual({ ok: true, value: 250_000_000n });
    expect(parseUsdcInput(" 12.5 ")).toEqual({ ok: true, value: 12_500_000n });
    expect(parseUsdcInput("0.000001")).toEqual({ ok: true, value: 1n });
    expect(parseUsdcInput(".5")).toEqual({ ok: true, value: 500_000n });
    expect(parseUsdcInput("1,234.56")).toEqual({ ok: true, value: 1_234_560_000n });
  });

  it("rejects empty, malformed, zero and over-precise input", () => {
    expect(parseUsdcInput("").ok).toBe(false);
    expect(parseUsdcInput(".").ok).toBe(false);
    expect(parseUsdcInput("1e3").ok).toBe(false);
    expect(parseUsdcInput("-5").ok).toBe(false);
    expect(parseUsdcInput("0").ok).toBe(false);
    expect(parseUsdcInput("1.0000001")).toEqual({
      ok: false,
      message: "USDC has at most 6 decimal places.",
    });
    expect(parseUsdcInput("1.0000001", undefined, "Shares")).toEqual({
      ok: false,
      message: "Shares have at most 6 decimal places.",
    });
  });

  it("enforces a maximum", () => {
    expect(parseUsdcInput("10", 10_000_000n).ok).toBe(true);
    expect(parseUsdcInput("10.000001", 10_000_000n)).toEqual({
      ok: false,
      message: "That is more than available.",
    });
  });

  it("round-trips units to input text", () => {
    expect(usdcToInput(12_500_000n)).toBe("12.5");
    expect(usdcToInput(3_000_000n)).toBe("3");
    expect(usdcToInput(1n)).toBe("0.000001");
    expect(parseUsdcInput(usdcToInput(987_654_321n))).toEqual({ ok: true, value: 987_654_321n });
  });
});
