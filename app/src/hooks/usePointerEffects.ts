"use client";

import { useEffect, type RefObject } from "react";
import { hasFinePointer, prefersReducedMotion } from "@/lib/motion";

/**
 * Time constant of the grid glow's follow, in milliseconds. The glow covers 1 - e^(-t/τ) of the
 * way in t ms at any frame rate: 95% within 3τ = 120 ms.
 */
export const GLOW_TAU_MS = 40;

/**
 * The one listener behind the site's pointer effects. On each animation frame at most, it sets
 * --x and --y (pixels from the card's top-left) on the card under the pointer and every card
 * around it. It also eases the background grid glow's --mx and --my toward the pointer, running
 * frames only until the glow has caught up. Nothing runs on touch devices, and the grid glow
 * stays off for reduced motion (card highlights are colour only, so they stay).
 */
export function usePointerEffects(grid: RefObject<HTMLElement | null>) {
  // `grid` holds the glow's two layers: its --mx/--my place the masked lines, and its
  // [data-bloom] child, a blurred teal disc, moves by transform only.
  useEffect(() => {
    if (!hasFinePointer()) return;
    const root = document.documentElement;
    const glide = !prefersReducedMotion();
    const target = { x: 0, y: 0 };
    const shown = { x: 0, y: 0, placed: false };
    let frame = 0;
    let easing = 0;
    let lastTime = 0;
    let last: PointerEvent | null = null;

    const place = () => {
      const layer = grid.current;
      if (!layer) return;
      layer.style.setProperty("--mx", `${shown.x.toFixed(1)}px`);
      layer.style.setProperty("--my", `${shown.y.toFixed(1)}px`);
      const bloom = layer.querySelector<HTMLElement>("[data-bloom]");
      if (bloom) {
        bloom.style.transform = `translate3d(${shown.x.toFixed(1)}px, ${shown.y.toFixed(1)}px, 0)`;
      }
    };

    const ease = (now: number) => {
      easing = 0;
      const dt = lastTime === 0 ? 1000 / 60 : Math.min(100, Math.max(0, now - lastTime));
      lastTime = now;
      const k = 1 - Math.exp(-dt / GLOW_TAU_MS);
      shown.x += (target.x - shown.x) * k;
      shown.y += (target.y - shown.y) * k;
      if (Math.abs(target.x - shown.x) < 0.5 && Math.abs(target.y - shown.y) < 0.5) {
        shown.x = target.x;
        shown.y = target.y;
        lastTime = 0;
      } else {
        easing = requestAnimationFrame(ease);
      }
      place();
    };

    const apply = () => {
      frame = 0;
      const e = last;
      last = null;
      if (!e) return;
      root.dataset.pointer = "fine";
      if (glide) {
        target.x = e.clientX;
        target.y = e.clientY;
        if (!shown.placed) {
          // The first move places the glow under the pointer; later moves glide to it.
          shown.x = target.x;
          shown.y = target.y;
          shown.placed = true;
          place();
        } else if (easing === 0) {
          easing = requestAnimationFrame(ease);
        }
      }
      let card = e.target instanceof Element ? e.target.closest<HTMLElement>(".spot") : null;
      while (card) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--x", `${Math.round(e.clientX - rect.left)}px`);
        card.style.setProperty("--y", `${Math.round(e.clientY - rect.top)}px`);
        card = card.parentElement?.closest<HTMLElement>(".spot") ?? null;
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      last = e;
      if (frame === 0) frame = requestAnimationFrame(apply);
    };

    const onLeave = (e: MouseEvent) => {
      if (e.relatedTarget === null) delete root.dataset.pointer;
    };

    document.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("mouseout", onLeave);
    return () => {
      document.removeEventListener("pointermove", onMove);
      window.removeEventListener("mouseout", onLeave);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(easing);
      delete root.dataset.pointer;
    };
  }, [grid]);
}
