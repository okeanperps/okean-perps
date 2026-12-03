import { describe, expect, it } from "vitest";
import {
  formatBps,
  formatDuration,
  formatFixed,
  formatPrice,
  formatSignedPercent,
  formatSignedUsdc,
  formatShares,
  formatSize,
  formatUsdc,
  formatUtc,
  shortAddress,
} from "@/lib/format";

const WAD = 10n ** 18n;

describe("formatFixed", () => {
  it("groups thousands and rounds half away from zero", () => {
    expect(formatFixed(1_234_567_890n, 6, 2)).toBe("1,234.57");
    expect(formatFixed(1_234_565_000n, 6, 2)).toBe("1,234.57");
    expect(formatFixed(1_234_564_999n, 6, 2)).toBe("1,234.56");
    expect(formatFixed(-1_234_565_000n, 6, 2)).toBe("−1,234.57");
  });

  it("pads small values and drops the sign of a rounded zero", () => {
    expect(formatFixed(5n, 6, 2)).toBe("0.00");
    expect(formatFixed(-4_000n, 6, 2)).toBe("0.00");
    expect(formatFixed(10_000n, 6, 2)).toBe("0.01");
  });

  it("adds zeros when asking for more places than the value holds", () => {
    expect(formatFixed(15n, 1, 3)).toBe("1.500");
    expect(formatFixed(7n, 0, 0)).toBe("7");
  });
});

describe("amount formats", () => {
  it("formats USDC to two places", () => {
    expect(formatUsdc(2_000_000_000n)).toBe("2,000.00");
  });

  it("signs profit and loss explicitly", () => {
    expect(formatSignedUsdc(12_300_000n)).toBe("+12.30");
    expect(formatSignedUsdc(-12_300_000n)).toBe("−12.30");
    expect(formatSignedUsdc(0n)).toBe("0.00");
  });

  it("formats sizes to four places", () => {
    expect(formatSize(15n * WAD + WAD / 3n)).toBe("15.3333");
    // Vault shares carry USDC's 6 decimals.
    expect(formatShares(1_234_567_891n)).toBe("1,234.5679");
  });

  it("formats signed ratios as percentages", () => {
    expect(formatSignedPercent(25n * 10n ** 15n)).toBe("+2.50%");
    expect(formatSignedPercent(-315n * 10n ** 14n)).toBe("−3.15%");
    expect(formatSignedPercent(0n)).toBe("0.00%");
  });

  it("formats basis points as percentages", () => {
    expect(formatBps(6n)).toBe("0.06%");
    expect(formatBps(1667n)).toBe("16.67%");
    expect(formatBps(10_000n)).toBe("100.00%");
  });
});

describe("formatPrice", () => {
  it("uses two places from 1,000", () => {
    expect(formatPrice(123_456n * WAD + WAD / 2n)).toBe("123,456.50");
  });

  it("uses four places from 1", () => {
    expect(formatPrice(3n * WAD + (WAD * 14159n) / 100000n)).toBe("3.1416");
  });

  it("keeps five significant digits below 1", () => {
    expect(formatPrice((WAD * 12345n) / 10_000_000n)).toBe("0.0012345");
    expect(formatPrice(WAD / 2n)).toBe("0.50000");
    expect(formatPrice(123n)).toBe("0.000000000000000123");
  });

  it("formats zero", () => {
    expect(formatPrice(0n)).toBe("0.00");
  });
});

describe("time formats", () => {
  it("prints UTC", () => {
    expect(formatUtc(1_796_306_700)).toBe("2026-12-03 14:05 UTC");
  });

  it("prints countdowns", () => {
    expect(formatDuration(90_061)).toBe("1 d 1 h 1 m");
    expect(formatDuration(3_600)).toBe("1 h");
    expect(formatDuration(59)).toBe("59 s");
    expect(formatDuration(0)).toBe("now");
  });
});

describe("shortAddress", () => {
  it("keeps the start and the end", () => {
    expect(shortAddress("0x1234567890abcdef1234567890abcdef12345678")).toBe("0x1234…5678");
  });
});
