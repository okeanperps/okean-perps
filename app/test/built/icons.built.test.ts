import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const out = resolve(import.meta.dirname, "../../out");

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "_next" ? [] : htmlFiles(path);
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

const pages = existsSync(out) ? htmlFiles(out) : [];

describe("the built site's icons", () => {
  it("has pages to check", () => {
    expect(pages.map((page) => relative(out, page).replaceAll("\\", "/"))).toEqual(
      expect.arrayContaining(["index.html", "404.html", "markets/index.html", "docs/index.html"]),
    );
  });

  it.each(pages.map((page) => [relative(out, page).replaceAll("\\", "/"), page]))(
    "%s links the tab icons and the home-screen icon",
    (_, page) => {
      const html = readFileSync(page, "utf8");
      const links = html.match(/<link[^>]*rel="(?:icon|apple-touch-icon)"[^>]*>/g) ?? [];
      expect(links).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/rel="icon".*href="\/favicon\.ico".*sizes="16x16 32x32 48x48"/),
          expect.stringMatching(/rel="icon".*href="\/icon\.svg".*type="image\/svg\+xml"/),
          expect.stringMatching(/rel="apple-touch-icon".*href="\/apple-icon\.png"/),
        ]),
      );
    },
  );

  it("writes favicon.ico, icon.svg and apple-icon.png", () => {
    const ico = readFileSync(join(out, "favicon.ico"));
    // An icon file holding the 16, 32 and 48 px images.
    expect([ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([1, 3]);
    expect([0, 1, 2].map((i) => ico.readUInt8(6 + 16 * i))).toEqual([16, 32, 48]);
    expect(readFileSync(join(out, "icon.svg"), "utf8")).toMatch(/^<svg /);
    expect(existsSync(join(out, "apple-icon.png"))).toBe(true);
  });
});
