"use client";

import { useSyncExternalStore } from "react";

/** Sizes are designed at a 16 px root; the page sets its root a tenth smaller (see globals.css). */
const DESIGN_ROOT_PX = 16;

let scale: number | null = null;

function read(): number {
  if (scale === null) {
    const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
    scale = px > 0 ? px / DESIGN_ROOT_PX : 1;
  }
  return scale;
}

const subscribe = () => () => {};

/**
 * How much the page's root size scales the design: 0.9 at the browser's default text size, more
 * for a visitor who set larger text. Drawings sized in pixels (the charts) multiply by it, so they
 * follow the rest of the page. 1 on the server.
 */
export function useRootScale(): number {
  return useSyncExternalStore(subscribe, read, () => 1);
}
