/** Media queries the motion and pointer effects follow. */
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** Devices with a mouse or trackpad; touch screens get no pointer effects. */
export const FINE_POINTER = "(hover: hover) and (pointer: fine)";

function matches(query: string): boolean | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(query).matches : null;
}

/** Whether to keep still: asked for, or a browser that cannot say. */
export function prefersReducedMotion(): boolean {
  return matches(REDUCED_MOTION) ?? true;
}

/** Whether this device hovers with a fine pointer. */
export function hasFinePointer(): boolean {
  return matches(FINE_POINTER) ?? false;
}
