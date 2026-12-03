// @vitest-environment node
import { readFileSync } from "node:fs";
import { parse, wcagContrast } from "culori";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

function tokens(selector: string): Record<string, string> {
  const escaped = selector.replace(/[[\]"]/g, "\\$&");
  const block = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (!block) throw new Error(`no ${selector} block in globals.css`);
  const out: Record<string, string> = {};
  for (const match of block.matchAll(/--([\w-]+):\s*(oklch\([^)]*\))/g)) {
    out[match[1]!] = match[2]!;
  }
  return out;
}

// Text colour on background colour, and the WCAG AA minimum for normal text.
const PAIRS: ReadonlyArray<[string, string]> = [
  ["ink", "bg"],
  ["ink", "bg-raised"],
  ["ink", "bg-sunken"],
  ["ink-muted", "bg"],
  ["ink-muted", "bg-raised"],
  ["ink-muted", "bg-sunken"],
  ["accent-text", "bg"],
  ["accent-text", "bg-raised"],
  ["accent-ink", "accent"],
  ["accent-ink", "accent-2"],
  ["long", "bg"],
  ["long", "bg-raised"],
  ["short", "bg"],
  ["short", "bg-raised"],
  ["warn-ink", "warn-bg"],
];

describe.each([
  ["light", ":root"],
  ["dark", '[data-theme="dark"]'],
])("%s theme", (_name, selector) => {
  const theme = tokens(selector);

  it.each(PAIRS)("%s on %s passes WCAG AA", (text, background) => {
    const fg = parse(theme[text]!);
    const bg = parse(theme[background]!);
    expect(fg, text).toBeDefined();
    expect(bg, background).toBeDefined();
    expect(wcagContrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it("focus ring stands out from the page", () => {
    expect(wcagContrast(parse(theme.focus!)!, parse(theme.bg!)!)).toBeGreaterThanOrEqual(3);
  });

  it.each(["bg", "bg-raised"])("chart line stands out from %s", (background) => {
    expect(wcagContrast(parse(theme.chart!)!, parse(theme[background]!)!)).toBeGreaterThanOrEqual(
      3,
    );
  });
});
