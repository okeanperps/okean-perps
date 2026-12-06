// @vitest-environment node
import { describe, expect, it } from "vitest";
import { GET } from "@/app/og-image.png/route";

describe("the share image", () => {
  it("is a 1200 by 630 PNG, written out at build time", async () => {
    const response = await GET();
    expect(response.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    // The IHDR chunk: width then height, big-endian.
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  }, 60_000);
});
