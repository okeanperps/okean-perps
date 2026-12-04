import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PointerEffects } from "@/components/PointerEffects";
import { CURSOR_RADIUS, cursorEffect } from "@/lib/ocean";

function pointer(fine: boolean, reduced = false) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("reduce") ? reduced : fine && query.includes("pointer: fine"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

function move(target: Element, x: number, y: number, pointerType = "mouse") {
  const event = new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  target.dispatchEvent(event);
}

/** Two nested cards: an outer one at (100, 50) and an inner one at (140, 90). */
function cards() {
  document.body.innerHTML =
    '<div class="spot" id="outer"><div class="spot" id="inner"><span id="text">hi</span></div></div>';
  const outer = document.getElementById("outer")!;
  const inner = document.getElementById("inner")!;
  outer.getBoundingClientRect = () => ({ left: 100, top: 50 }) as DOMRect;
  inner.getBoundingClientRect = () => ({ left: 140, top: 90 }) as DOMRect;
  return { outer, inner, text: document.getElementById("text")! };
}

/** Animation frames run only when the test steps them, 60 a second of simulated time. */
let frames: FrameRequestCallback[] = [];
let clock = 0;
function step(count = 1) {
  for (let i = 0; i < count; i++) {
    clock += 1000 / 60;
    const due = frames;
    frames = [];
    for (const cb of due) cb(clock);
  }
}

const original = window.matchMedia;
beforeEach(() => {
  frames = [];
  clock = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});
afterEach(() => {
  window.matchMedia = original;
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.pointer;
});

describe("shared pointer effects", () => {
  it("lights the card under a mouse and every card around it", () => {
    pointer(true);
    const { container } = render(<PointerEffects />);
    const glow = container.querySelector<HTMLElement>(".grid-glow")!;
    const { outer, inner, text } = cards();
    move(text, 200, 150);
    step();
    expect(inner.style.getPropertyValue("--x")).toBe("60px");
    expect(inner.style.getPropertyValue("--y")).toBe("60px");
    expect(outer.style.getPropertyValue("--x")).toBe("100px");
    expect(outer.style.getPropertyValue("--y")).toBe("100px");
    expect(glow.getAttribute("aria-hidden")).toBe("true");
    expect(document.documentElement.dataset.pointer).toBe("fine");
  });

  it("ignores touch, and does nothing at all on devices without a fine pointer", () => {
    pointer(true);
    const first = render(<PointerEffects />);
    let { inner, text } = cards();
    move(text, 200, 150, "touch");
    step();
    expect(inner.style.getPropertyValue("--x")).toBe("");
    first.unmount();

    pointer(false);
    render(<PointerEffects />);
    ({ inner, text } = cards());
    move(text, 200, 150);
    step();
    expect(inner.style.getPropertyValue("--x")).toBe("");
    expect(document.documentElement.dataset.pointer).toBeUndefined();
  });
});

describe("the grid glow", () => {
  const at = (el: HTMLElement) => [
    el.style.getPropertyValue("--mx"),
    el.style.getPropertyValue("--my"),
  ];

  it("starts under the pointer, then follows it, 95% of the way within 120 ms", () => {
    pointer(true);
    const { container } = render(<PointerEffects />);
    const glow = container.querySelector<HTMLElement>(".grid-glow")!;
    const bloom = container.querySelector<HTMLElement>("[data-bloom]")!;
    move(document.body, 200, 150);
    step();
    expect(at(glow)).toEqual(["200.0px", "150.0px"]);
    expect(bloom.style.transform).toBe("translate3d(200.0px, 150.0px, 0)");

    move(document.body, 400, 150);
    step(2);
    // One eased frame: behind the pointer, but well on its way.
    const first = parseFloat(at(glow)[0]!);
    expect(first).toBeGreaterThan(250);
    expect(first).toBeLessThan(300);
    // 120 ms after the move (7 more frames at 60 a second), at least 95% of the way.
    step(7);
    expect(parseFloat(at(glow)[0]!)).toBeGreaterThanOrEqual(390);
    step(40);
    expect(at(glow)).toEqual(["400.0px", "150.0px"]);
    expect(bloom.style.transform).toBe("translate3d(400.0px, 150.0px, 0)");
    // Caught up: no more frames are asked for while the pointer rests.
    expect(frames).toHaveLength(0);
  });

  it("stays off for reduced motion, while cards still light up", () => {
    pointer(true, true);
    const { container } = render(<PointerEffects />);
    const glow = container.querySelector<HTMLElement>(".grid-glow")!;
    const { inner, text } = cards();
    move(text, 200, 150);
    step();
    expect(at(glow)).toEqual(["", ""]);
    expect(inner.style.getPropertyValue("--x")).toBe("60px");
  });
});

describe("the sea's answer to the pointer", () => {
  it("swells and glows most under the pointer, fading to nothing at the edge", () => {
    const centre = cursorEffect(0, 0, 1, 0);
    const halfway = cursorEffect(CURSOR_RADIUS / 2, 0, 1, 0);
    expect(centre.glow).toBe(1);
    expect(centre.lift).toBeGreaterThan(0);
    expect(halfway.glow).toBeLessThan(centre.glow);
    expect(halfway.glow).toBeGreaterThan(0);
    expect(cursorEffect(CURSOR_RADIUS, 0, 1, 0)).toEqual({ lift: 0, glow: 0 });
    // Inside the square but beyond the circle.
    expect(cursorEffect(120, 120, 1, 0)).toEqual({ lift: 0, glow: 0 });
  });

  it("eases in with the pointer's strength and ripples over time", () => {
    expect(cursorEffect(0, 0, 0, 0)).toEqual({ lift: 0, glow: 0 });
    expect(cursorEffect(0, 0, 0.5, 0).glow).toBe(0.5);
    const lifts = Array.from({ length: 12 }, (_, i) => cursorEffect(40, 0, 1, i * 0.3).lift);
    expect(Math.max(...lifts) - Math.min(...lifts)).toBeGreaterThan(4);
    expect(Math.min(...lifts)).toBeGreaterThan(0);
  });
});
