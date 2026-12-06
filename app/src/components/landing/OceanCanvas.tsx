"use client";

import { useEffect, useRef } from "react";
import { hasFinePointer } from "@/lib/motion";
import {
  crestLine,
  cursorEffect,
  depthAlpha,
  dotSize,
  gridFor,
  oceanPoints,
  type OceanPoint,
} from "@/lib/ocean";
import { NARROW_MAX_WIDTH, OCEAN_DRAWINGS } from "./OceanStatic";

const FRAME_MS = 1000 / 60;

function readColour(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/**
 * The rolling ocean on a 2D canvas. Its code loads, and it starts, only once the page has loaded
 * and gone idle (see OceanHero); it draws at most 60 frames a second, and stops while it is off
 * screen or the tab is hidden. Not mounted for reduced motion.
 */
export function OceanCanvas({ className, onReady }: { className?: string; onReady: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    // The scene's own size: the canvas's on a wide screen; on a phone the phone-shaped still
    // drawing's, fitted to the canvas as that drawing is (scaled to cover, centred), so the first
    // frame matches the drawing it replaces.
    let width = 0;
    let height = 0;
    let fit = { scale: 1, x: 0, y: 0 };
    let ratio = 1;
    let grid = gridFor({ width: 1, height: 1 });
    let dot = "";
    let line = "";
    let frame = 0;
    let last = 0;
    let visible = false;
    let started = false;
    let announced = false;
    const t0 = performance.now();
    // The pointer, in the canvas's own pixels, and how strongly the sea answers it (eased).
    const pointer = { x: 0, y: 0, inside: false, strength: 0 };
    const boosted: { p: OceanPoint; size: number; glow: number }[] = [];

    const colours = () => {
      dot = readColour("--chart", "#0093a1");
      line = readColour("--accent-2", "#2f8fb0");
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      ratio = Math.min(window.devicePixelRatio || 1, rect.width < 700 ? 1.5 : 2);
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
      if (rect.width <= NARROW_MAX_WIDTH) {
        const { view, density } = OCEAN_DRAWINGS.narrow;
        const scale = Math.max(rect.width / view.width, rect.height / view.height);
        width = view.width;
        height = view.height;
        fit = {
          scale,
          x: (rect.width - view.width * scale) / 2,
          y: (rect.height - view.height * scale) / 2,
        };
        grid = gridFor(view, density);
      } else {
        width = rect.width;
        height = rect.height;
        fit = { scale: 1, x: 0, y: 0 };
        grid = gridFor({ width, height }, 1);
      }
    };

    const draw = (now: number) => {
      const view = { width, height };
      const t = (now - t0) / 1000;
      pointer.strength += ((pointer.inside ? 1 : 0) - pointer.strength) * 0.08;
      if (pointer.strength < 0.002) pointer.strength = 0;
      const strength = pointer.strength;
      boosted.length = 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const s = ratio * fit.scale;
      ctx.setTransform(s, 0, 0, s, ratio * fit.x, ratio * fit.y);
      ctx.fillStyle = dot;
      for (const row of oceanPoints(view, t, grid)) {
        if (row.length === 0) continue;
        const near = row[0]!.near;
        const size = dotSize(near);
        ctx.globalAlpha = depthAlpha(near);
        for (const p of row) {
          const fx = cursorEffect(p.sx - pointer.x, p.sy - pointer.y, strength, t);
          if (fx.glow > 0.04) {
            p.sy -= fx.lift * (0.4 + 0.6 * near);
            boosted.push({ p, size, glow: fx.glow });
            continue;
          }
          ctx.fillRect(p.sx - size / 2, p.sy - size / 2, size, size);
        }
      }
      // Dots near the pointer: lifted, a little larger, and brighter, in the price line's colour.
      ctx.fillStyle = line;
      for (const { p, size, glow } of boosted) {
        const s = size * (1 + 0.5 * glow);
        ctx.globalAlpha = Math.min(1, depthAlpha(p.near) + 0.55 * glow);
        ctx.fillRect(p.sx - s / 2, p.sy - s / 2, s, s);
      }
      const crest = crestLine(view, t);
      if (strength > 0) {
        for (const c of crest)
          c.sy -= cursorEffect(c.sx - pointer.x, c.sy - pointer.y, strength, t).lift * 0.5;
      }
      ctx.beginPath();
      crest.forEach((p, i) => (i ? ctx.lineTo(p.sx, p.sy) : ctx.moveTo(p.sx, p.sy)));
      ctx.strokeStyle = line;
      ctx.lineJoin = "round";
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      if (!announced) {
        announced = true;
        onReady();
      }
    };

    const loop = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      if (now - last >= FRAME_MS - 1) {
        last = now;
        draw(now);
      }
      frame = requestAnimationFrame(loop);
    };

    const wake = () => {
      if (started && visible && !document.hidden && frame === 0) {
        frame = requestAnimationFrame(loop);
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      wake();
    });
    const sizer = new ResizeObserver(() => {
      resize();
      if (started) draw(performance.now());
    });
    const themes = new MutationObserver(colours);
    const onVisibility = () => wake();
    const fine = hasFinePointer();
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      // In the scene's own units.
      const rect = canvas.getBoundingClientRect();
      pointer.x = (e.clientX - rect.left - fit.x) / fit.scale;
      pointer.y = (e.clientY - rect.top - fit.y) / fit.scale;
      pointer.inside =
        pointer.x >= 0 && pointer.y >= 0 && pointer.x <= width && pointer.y <= height;
    };
    const onPointerOut = (e: MouseEvent) => {
      if (e.relatedTarget === null) pointer.inside = false;
    };

    const start = () => {
      started = true;
      colours();
      resize();
      observer.observe(canvas);
      sizer.observe(canvas);
      themes.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
      document.addEventListener("visibilitychange", onVisibility);
      if (fine) {
        window.addEventListener("pointermove", onPointer, { passive: true });
        window.addEventListener("mouseout", onPointerOut);
      }
    };

    // Mounted only once the page has loaded and gone idle, so it starts straight away.
    start();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sizer.disconnect();
      themes.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("mouseout", onPointerOut);
    };
  }, [onReady]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
