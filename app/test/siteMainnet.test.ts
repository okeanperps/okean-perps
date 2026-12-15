import { describe, expect, it, vi } from "vitest";

// The mainnet build: the one shared and indexed.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});

const { metadata: root } = await import("@/app/layout");
const { metadata: landing } = await import("@/app/page");
const { metadata: markets } = await import("@/app/markets/page");
const { metadata: launch } = await import("@/app/launch/page");
const { metadata: vault } = await import("@/app/vault/page");
const { metadata: portfolio } = await import("@/app/portfolio/page");
const { metadata: docs } = await import("@/app/docs/page");
const { metadata: trade } = await import("@/app/trade/page");
const { default: robots } = await import("@/app/robots");
const { default: sitemap } = await import("@/app/sitemap");
const { SITE_DESCRIPTION, SHARE_LINE } = await import("@/lib/site");

const CARD = { url: "/og-image.png", width: 1200, height: 630 };

describe("the share card on mainnet", () => {
  it("names the site, says what it is in one line, and points to the image", () => {
    expect(String(root.metadataBase)).toBe("https://www.okeanperps.com/");
    expect(root.title).toEqual({ default: "Okean Perps", template: "%s | Okean Perps" });
    expect(SHARE_LINE).toBe("Perpetuals for every pool on Robinhood Chain and Elysium");
    expect(root.description).toBe(SITE_DESCRIPTION);
    expect(SITE_DESCRIPTION).toMatch(/^Perpetuals for every pool on Robinhood Chain and Elysium: /);
    expect(root.openGraph).toMatchObject({
      type: "website",
      siteName: "Okean Perps",
      title: "Okean Perps",
      url: "/",
      images: [CARD],
    });
    expect(root.twitter).toMatchObject({
      card: "summary_large_image",
      site: "@okeanperps",
      title: "Okean Perps",
      images: [CARD],
    });
    // Indexed: only testnet builds are kept out of search results.
    expect(root.robots).toBeUndefined();
    expect(landing).toEqual({ alternates: { canonical: "/" } });
  });

  it.each([
    ["Markets", markets, "/markets/"],
    ["Launch a market", launch, "/launch/"],
    ["Vaults", vault, "/vault/"],
    ["Portfolio", portfolio, "/portfolio/"],
    ["Docs", docs, "/docs/"],
  ] as const)("gives %s its own title, description and preview", (title, page, path) => {
    expect(page.title).toBe(title);
    expect(page.description).toEqual(expect.any(String));
    expect(page.description).not.toBe(SITE_DESCRIPTION);
    expect(page.alternates).toEqual({ canonical: path });
    const shared = { title: `${title} | Okean Perps`, description: page.description };
    expect(page.openGraph).toMatchObject({ ...shared, url: path, images: [CARD] });
    expect(page.twitter).toMatchObject({
      ...shared,
      card: "summary_large_image",
      site: "@okeanperps",
      images: [CARD],
    });
  });

  it("keeps the old trade address out of search results", () => {
    expect(trade.robots).toEqual({ index: false });
    expect(trade.alternates).toEqual({ canonical: "/markets/" });
  });
});

describe("search on mainnet", () => {
  it("lets search engines in and points them to the sitemap", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: "https://www.okeanperps.com/sitemap.xml",
    });
  });

  it("lists the public pages only", () => {
    expect(sitemap().map((entry) => entry.url)).toEqual([
      "https://www.okeanperps.com/",
      "https://www.okeanperps.com/markets/",
      "https://www.okeanperps.com/launch/",
      "https://www.okeanperps.com/runes/",
      "https://www.okeanperps.com/vault/",
      "https://www.okeanperps.com/portfolio/",
      "https://www.okeanperps.com/earnings/",
      "https://www.okeanperps.com/docs/",
      "https://www.okeanperps.com/docs/python/",
      "https://www.okeanperps.com/quantum/",
    ]);
    const urls = sitemap()
      .map((entry) => entry.url)
      .join(" ");
    expect(urls).not.toMatch(/test-tokens|404|not-found|\/trade/);
  });
});
