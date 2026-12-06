import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { metadata as root } from "@/app/layout";
import { metadata as markets } from "@/app/markets/page";
import robots from "@/app/robots";
import { SHARE_CARD_COLOURS } from "@/lib/brand";

// Tests build for testnet, as CI's first build does.
describe("a testnet build", () => {
  it("is marked noindex on every page", () => {
    expect(root.robots).toEqual({ index: false, follow: false });
    // Pages add their own title and preview, never their own robots setting.
    expect(markets.robots).toBeUndefined();
  });

  it("asks search engines to stay away, and drops the sitemap after the build", () => {
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    const prune = readFileSync(
      resolve(import.meta.dirname, "../scripts/prune-network.mjs"),
      "utf8",
    );
    expect(prune).toMatch(/network !== "mainnet"[\s\S]*rmSync\(sitemap\)/);
  });
});

describe("the share card's colours", () => {
  it("are the light theme's", () => {
    expect(SHARE_CARD_COLOURS).toMatchObject({ background: "#f8f7f4", accent: "#006967" });
  });
});
