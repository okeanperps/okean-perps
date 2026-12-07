// @vitest-environment node
import { readFileSync } from "node:fs";
import { parse, rgb, wcagContrast, type Color } from "culori";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

function tokens(selector: string): Record<string, string> {
  const escaped = selector.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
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

  it.each(
    ["chart", "chart-up", "chart-down"].flatMap((mark) => [
      [mark, "bg"],
      [mark, "bg-raised"],
    ]),
  )("%s marks stand out from %s", (mark, background) => {
    expect(wcagContrast(parse(theme[mark]!)!, parse(theme[background]!)!)).toBeGreaterThanOrEqual(
      3,
    );
  });

  // Hover tints sit over cards and rows; text on top must still pass, at both stacked at once.
  it.each([
    ["ink", "bg-raised"],
    ["ink-muted", "bg-raised"],
    ["ink-muted", "bg"],
    ["accent-text", "bg-raised"],
    ["long", "bg-raised"],
    ["short", "bg-raised"],
  ])("%s on %s under the hover glow passes WCAG AA", (text, background) => {
    let under = parse(theme[background]!)!;
    for (const tint of ["spot-glow", "row-hover"]) under = over(parse(theme[tint]!)!, under);
    expect(wcagContrast(parse(theme[text]!)!, under)).toBeGreaterThanOrEqual(4.5);
  });
});

/** `top` (with its alpha) painted over the opaque `bottom`, as plain sRGB. */
function over(top: Color, bottom: Color): Color {
  const a = top.alpha ?? 1;
  const t = rgb(top)!;
  const b = rgb(bottom)!;
  return {
    mode: "rgb",
    r: t.r * a + b.r * (1 - a),
    g: t.g * a + b.g * (1 - a),
    b: t.b * a + b.b * (1 - a),
  };
}
