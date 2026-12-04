"use client";

import { useRef } from "react";
import { usePointerEffects } from "@/hooks/usePointerEffects";

/**
 * Mounts the shared pointer listener and the grid glow: a blurred teal bloom, and over it the
 * grid lines in teal, shown only in a soft circle that follows the pointer. Both sit between the
 * page backdrop and the content.
 */
export function PointerEffects() {
  const grid = useRef<HTMLDivElement>(null);
  usePointerEffects(grid);
  return (
    <div ref={grid} className="grid-glow" aria-hidden="true">
      <div className="grid-bloom" data-bloom="" />
      <div className="grid-lines" />
    </div>
  );
}
