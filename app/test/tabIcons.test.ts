// @vitest-environment node
import { parse, wcagContrast } from "culori";
import { describe, expect, it } from "vitest";
import { GET as favicon } from "@/app/favicon.ico/route";
import { GET as svgIcon } from "@/app/icon.svg/route";
import { MARK_RING, MARK_WAVE } from "@/lib/brand";
import { FAVICON_SIZES, TAB_ICON_COLOURS } from "@/lib/icons";

const contrast = (a: string, b: string) => wcagContrast(parse(a)!, parse(b)!);

describe("the tab icons", () => {
  it("serves /icon.svg as the logo mark on its tile", async () => {
    const response = svgIcon();
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    const svg = await response.text();
    expect(svg).toContain(`d="${MARK_RING}"`);
    expect(svg).toContain(`d="${MARK_WAVE}"`);
    expect(svg).toContain(`fill="${TAB_ICON_COLOURS.background}"`);
  });

  it("packs /favicon.ico with the mark at 16, 32 and 48 px", async () => {
    const response = await favicon();
    expect(response.headers.get("content-type")).toBe("image/x-icon");
    const ico = Buffer.from(await response.arrayBuffer());
    // Header: reserved 0, type 1 (icon), then the image count.
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([
      0,
      1,
      FAVICON_SIZES.length,
    ]);
    FAVICON_SIZES.forEach((size, i) => {
      const entry = 6 + 16 * i;
      expect([ico.readUInt8(entry), ico.readUInt8(entry + 1)]).toEqual([size, size]);
      expect(ico.readUInt16LE(entry + 6)).toBe(32);
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      const png = ico.subarray(offset, offset + length);
      expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
      // The IHDR chunk: width then height, big-endian.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    });
    const last = 6 + 16 * (FAVICON_SIZES.length - 1);
    expect(ico.readUInt32LE(last + 12) + ico.readUInt32LE(last + 8)).toBe(ico.length);
  }, 60_000);

  it("reads on light and dark tabs: the tile stands out on light, the mark on dark", () => {
    const { background, mark } = TAB_ICON_COLOURS;
    expect(contrast(mark, background)).toBeGreaterThanOrEqual(4.5);
    // A white tab strip and a near-black one.
    expect(contrast(background, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(mark, "#202124")).toBeGreaterThanOrEqual(4.5);
  });
});
