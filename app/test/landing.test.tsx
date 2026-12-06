import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/contracts", async () => (await import("./fixtures")).noContractsModule());

import HomePage from "@/app/page";
import { LOSS_STEPS } from "@/components/landing/LossWaterfall";
import { OceanHero } from "@/components/landing/OceanHero";
import { NARROW_MAX_WIDTH, OCEAN_DRAWINGS, OceanStatic } from "@/components/landing/OceanStatic";
import { WordCycle } from "@/components/landing/WordCycle";
import { crestLine, depthAlpha, dotSize, gridFor, oceanPoints, waveHeight } from "@/lib/ocean";
import { marginTokenRead } from "./fixtures";

function motion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("reduce"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
  vi.useRealTimers();
});

describe("the ocean", () => {
  const view = { width: 1280, height: 720 };

  it("keeps every drawn point on screen, far rows first and fainter", () => {
    // The nearest rows can fall just below the screen; they are culled and come back empty.
    const rows = oceanPoints(view, 3.2).filter((row) => row.length > 0);
    const points = rows.flat();
    expect(points.length).toBeGreaterThan(2000);
    for (const p of points) {
      expect(p.sx).toBeGreaterThanOrEqual(-4);
      expect(p.sx).toBeLessThanOrEqual(view.width + 4);
      expect(p.sy).toBeLessThanOrEqual(view.height + 4);
    }
    expect(rows[0]![0]!.near).toBeLessThan(rows.at(-1)![0]!.near);
    expect(depthAlpha(0)).toBeLessThan(depthAlpha(1));
    expect(dotSize(0)).toBeLessThan(dotSize(1));
  });

  it("rolls: the same point rises and falls over time, within a gentle swell", () => {
    const heights = Array.from({ length: 40 }, (_, i) => waveHeight(0.5, 2, i * 0.5));
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.2);
    expect(Math.max(...heights.map(Math.abs))).toBeLessThan(0.4);
  });

  it("draws the price line across the whole width, below the horizon", () => {
    const line = crestLine(view, 0);
    expect(line[0]!.sx).toBeCloseTo(0, 5);
    expect(line.at(-1)!.sx).toBeCloseTo(view.width, 5);
    for (const p of line) expect(p.sy).toBeGreaterThan(view.height * 0.36);
  });

  it("uses fewer points on a phone", () => {
    const phone = gridFor({ width: 360, height: 640 }, 0.75);
    const desktop = gridFor(view);
    expect(phone.cols * phone.rows).toBeLessThan(desktop.cols * desktop.rows);
  });
});

describe("the headline word", () => {
  const shown = () =>
    [...document.querySelectorAll("span > span")].find((el) => el.className.includes("wordIn"))
      ?.textContent;

  it("cycles token, pool, meme and launch", () => {
    vi.useFakeTimers();
    motion(false);
    render(<WordCycle />);
    expect(shown()).toBe("token");
    act(() => vi.advanceTimersByTime(2600));
    expect(shown()).toBe("pool");
    act(() => vi.advanceTimersByTime(2600 * 3));
    expect(shown()).toBe("token");
  });

  it("stays still for reduced motion", () => {
    vi.useFakeTimers();
    motion(true);
    render(<WordCycle />);
    act(() => vi.advanceTimersByTime(2600 * 3));
    expect(shown()).toBe("token");
  });
});

describe("the still drawing", () => {
  it.each(["wide", "narrow"] as const)(
    "places every dot of the frozen ocean, each one where the wave puts it (%s)",
    (shape) => {
      const { container } = render(<OceanStatic shape={shape} />);
      const placed: string[] = [];
      for (const path of [...container.querySelectorAll("path")].slice(0, -2)) {
        let x = 0;
        let y = 0;
        for (const [, cmd, dx, dy] of path
          .getAttribute("d")!
          .matchAll(/([Mm])(-?\d+) (-?\d+)h0/g)) {
          x = cmd === "M" ? Number(dx) : x + Number(dx);
          y = cmd === "M" ? Number(dy) : y + Number(dy);
          placed.push(`${x},${y}`);
        }
      }
      const { view, density } = OCEAN_DRAWINGS[shape];
      expect(container.querySelector("svg")!.getAttribute("viewBox")).toBe(
        `0 0 ${view.width} ${view.height}`,
      );
      const expected = oceanPoints(view, 0, gridFor(view, density))
        .flat()
        .map((p) => `${Math.round(p.sx)},${Math.round(p.sy)}`);
      expect(placed.sort()).toEqual(expected.sort());
    },
  );

  it("on a phone, is the canvas's own first frame, so its start does not change the screen", () => {
    const { view, density } = OCEAN_DRAWINGS.narrow;
    const rows = oceanPoints(view, 0, gridFor(view, density)).filter((row) => row.length > 0);
    const { container } = render(<OceanStatic shape="narrow" />);
    const dots = [...container.querySelectorAll("path")].slice(0, -2);
    // One path a row, each in the size and opacity the canvas gives that row, as square dots.
    expect(dots).toHaveLength(rows.length);
    dots.forEach((path, i) => {
      const near = rows[i]![0]!.near;
      expect(Number(path.getAttribute("stroke-width"))).toBeCloseTo(dotSize(near));
      expect(Number(path.getAttribute("stroke-opacity"))).toBeCloseTo(depthAlpha(near));
      expect(path.getAttribute("stroke-linecap")).toBe("square");
    });
    // The canvas draws a phone's screen in this drawing's space, fitted the same way.
    const canvas = readFileSync(
      resolve(import.meta.dirname, "../src/components/landing/OceanCanvas.tsx"),
      "utf8",
    );
    expect(canvas).toMatch(/rect\.width <= NARROW_MAX_WIDTH[\s\S]*OCEAN_DRAWINGS\.narrow/);
    expect(NARROW_MAX_WIDTH).toBe(767);
  });
});

describe("the hero's canvas", () => {
  // jsdom draws nothing; the canvas only has to be there or not.
  const noDrawing = () => vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

  it("waits for the page to load and go idle and for the visitor, with the still drawing as the first paint", async () => {
    const getContext = noDrawing();
    motion(false);
    render(<OceanHero />);
    expect(document.querySelector("canvas")).toBeNull();
    expect(document.querySelector("svg")).toBeTruthy();
    // Loaded and idle, but nobody has touched the page: the sea stays still.
    await new Promise((done) => setTimeout(done, 800));
    expect(document.querySelector("canvas")).toBeNull();
    // The first movement starts it.
    act(() => {
      window.dispatchEvent(new Event("pointermove"));
    });
    await waitFor(() => expect(document.querySelector("canvas")).not.toBeNull(), {
      timeout: 5_000,
    });
    getContext.mockRestore();
  });

  it("starts once idle when the visitor moved before the page had settled", async () => {
    const getContext = noDrawing();
    motion(false);
    render(<OceanHero />);
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(document.querySelector("canvas")).toBeNull();
    await waitFor(() => expect(document.querySelector("canvas")).not.toBeNull(), {
      timeout: 5_000,
    });
    getContext.mockRestore();
  });

  it("never loads for reduced motion", async () => {
    const getContext = noDrawing();
    motion(true);
    render(<OceanHero />);
    await new Promise((done) => setTimeout(done, 800));
    expect(document.querySelector("canvas")).toBeNull();
    expect(getContext).not.toHaveBeenCalled();
    getContext.mockRestore();
  });
});

describe("landing page", () => {
  it("names the whole headline for screen readers and keeps both calls to action", () => {
    motion(true);
    render(<HomePage />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Perpetuals for every token, pool, meme and launch on Elysium",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Trade" }).getAttribute("href")).toMatch(/^\/markets/);
    expect(screen.getByRole("link", { name: "Launch a market" }).getAttribute("href")).toMatch(
      /^\/launch/,
    );
    expect(screen.getByText("Testnet")).toBeTruthy();
    expect(screen.getByText("Built on Elysium")).toBeTruthy();
    // Reduced motion: the still drawing only, no canvas.
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("states the four facts in the strip, naming the margin token once it is read", () => {
    motion(true);
    render(<HomePage />);
    const strip = screen.getByRole("list", { name: "At a glance" });
    const facts = () =>
      within(strip)
        .getAllByRole("listitem")
        .map((li) => li.textContent);
    // Before the factory has been read, nothing names a token it may not use.
    expect(facts()).toEqual([
      "Stablecoin margin",
      "2 preset tiers",
      "30-min time-averaged prices",
      "No admin keys",
    ]);
    act(() => void marginTokenRead("tUSDC"));
    expect(facts()[0]).toBe("tUSDC margin");
    expect(screen.getByText(/^Launch a market on a token’s/, { selector: "p" }).textContent).toBe(
      "Launch a market on a token’s tUSDC pool, or trade one long or short with tUSDC margin.",
    );
  });

  it("shows losses in the contracts' order", () => {
    motion(true);
    render(<HomePage />);
    expect(LOSS_STEPS.map((s) => s.title)).toEqual([
      "Trader margin",
      "Insurance",
      "Creator stake",
      "Vault liquidity",
      "Haircut on winners",
    ]);
    const section = screen.getByRole("region", { name: "Where losses go" });
    expect(
      within(section)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(LOSS_STEPS.map((s) => s.title));
  });

  it("describes the tiers in words, without numbers", () => {
    motion(true);
    render(<HomePage />);
    const tiers = screen.getByRole("region", { name: "Two preset tiers" });
    expect(within(tiers).getByText("Pools from 24 hours old")).toBeTruthy();
    expect(within(tiers).getByText("Pools from 7 days old")).toBeTruthy();
    expect(tiers.textContent).not.toMatch(/\d+(\.\d+)?\s*(x|%|USDC)/);
  });

  it("answers five questions in expandable entries", () => {
    motion(true);
    render(<HomePage />);
    const faq = screen.getByRole("region", { name: "Good to know" });
    expect(faq.querySelectorAll("details")).toHaveLength(5);
  });
});
