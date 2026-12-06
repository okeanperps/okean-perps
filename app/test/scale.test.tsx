import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const SRC = resolve(import.meta.dirname, "../src");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

const css = (path: string) => readFileSync(resolve(SRC, path), "utf8");

describe("the site's scale", () => {
  it("is set once, at the root, a tenth below the design", () => {
    const globals = css("app/globals.css");
    expect(globals).toMatch(/html \{\s*font-size: 90%;/);
    // Scaled through sizes, never by zooming or transforming the page.
    for (const file of cssFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/\bzoom\s*:/);
      expect(text, file).not.toMatch(/(html|body|\.shell|\.main)\s*\{[^}]*transform\s*:/);
    }
  });

  it("sizes type and corners in rem, so they follow the root", () => {
    const globals = css("app/globals.css");
    expect(globals).toContain("--radius: 0.875rem;");
    expect(globals).toContain("--radius-small: 0.5rem;");
    for (const file of cssFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      // Chart labels are in the chart's own units, which scale with the page.
      const fonts = [...text.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!);
      const fixed = fonts.filter((f) => /px/.test(f));
      if (file.endsWith("LineChart.module.css")) continue;
      expect(fixed, file).toEqual([]);
      const radii = [...text.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1]!);
      expect(
        radii.filter((r) => /\d+px/.test(r) && !/^999px$/.test(r.trim())),
        file,
      ).toEqual([]);
    }
  });
});

describe("the header's network switch", () => {
  it("never truncates the chain's name: it keeps its width and the actions wrap", () => {
    const shell = css("components/AppShell.module.css");
    const select = shell.match(/\.networkSelect \{([^}]*)\}/)![1]!;
    expect(select).not.toMatch(/max-width/);
    expect(select).toMatch(/white-space: nowrap/);
    expect(shell.match(/\.networkSwitch \{([^}]*)\}/)![1]).toMatch(/flex: none/);
    expect(shell.match(/\.actions \{([^}]*)\}/)![1]).toMatch(/flex-wrap: wrap/);
  });
});

describe("charts at the page's scale", () => {
  it("draw in design units and show them at the root's scale", async () => {
    vi.resetModules();
    document.documentElement.style.fontSize = "14.4px";
    try {
      const { LineChart } = await import("@/components/LineChart");
      const { container } = render(
        <LineChart
          title="Price"
          points={[
            { time: 1, value: 1n },
            { time: 2, value: 2n },
          ]}
          decimals={0}
          format={(v) => v.toString()}
        />,
      );
      const svg = container.querySelector("svg")!;
      expect(Number(svg.getAttribute("height"))).toBeCloseTo(200 * 0.9);
      const [, , viewWidth, viewHeight] = svg.getAttribute("viewBox")!.split(" ").map(Number);
      expect(viewHeight).toBe(200);
      expect(viewWidth! * 0.9).toBeCloseTo(Number(svg.getAttribute("width")));
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });
});
