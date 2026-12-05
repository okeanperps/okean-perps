"use client";

import { useSyncExternalStore } from "react";
import { prefersReducedMotion, REDUCED_MOTION } from "@/lib/motion";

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
