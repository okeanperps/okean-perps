"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { hasFinePointer, prefersReducedMotion, REDUCED_MOTION } from "@/lib/motion";
import {
  crestLine,
  cursorEffect,
  depthAlpha,
  dotSize,
  gridFor,
  oceanPoints,
  type OceanPoint,
} from "@/lib/ocean";

const FRAME_MS = 1000 / 60;

function readColour(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/**
 * The rolling ocean on a 2D canvas. Starts once the page is idle, draws at most 60 frames a
 * second, and stops while it is off screen or the tab is hidden. Not mounted for reduced motion.
 */
export function OceanCanvas({ className, onReady }: { className?: string; onReady: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let width = 0;
    let height = 0;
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
      const ratio = Math.min(window.devicePixelRatio || 1, rect.width < 700 ? 1.5 : 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      grid = gridFor({ width, height }, width < 700 ? 0.75 : 1);
    };

    const draw = (now: number) => {
      const view = { width, height };
      const t = (now - t0) / 1000;
      pointer.strength += ((pointer.inside ? 1 : 0) - pointer.strength) * 0.08;
      if (pointer.strength < 0.002) pointer.strength = 0;
      const strength = pointer.strength;
      boosted.length = 0;
      ctx.clearRect(0, 0, width, height);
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
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.inside =
        pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height;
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

    // Start after the page has painted and gone quiet, so the hero text loads first.
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(start, { timeout: 1500 })
      : window.setTimeout(start, 300);

    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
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

function subscribeMotion(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True when the reader asks for reduced motion; null while rendering on the server. */
export function useReducedMotion(): boolean | null {
  return useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => null);
}
