"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";

/** Below this many live markets, pools that could become markets are listed after them. */
export const FEW_MARKETS = 10;

// Loaded only when shown, so pages with markets enough carry none of its code.
const LaunchablePools = dynamic(() => import("./LaunchablePools").then((m) => m.LaunchablePools), {
  ssr: false,
});

/**
 * Pools that can become markets, after the real markets: shown once the markets have loaded, and
 * only while there are fewer than FEW_MARKETS of them. Their code loads and their pools are read
 * only when the place for them comes near the screen, so a page whose list sits further down does
 * no extra work while it loads.
 */
export function LaunchablePoolsSlot({
  factory,
  liveMarkets,
}: {
  factory: Address;
  /** Live markets on the network; undefined while they load. */
  liveMarkets: number | undefined;
}) {
  const show = liveMarkets !== undefined && liveMarkets < FEW_MARKETS;
  // Without IntersectionObserver there is no way to wait for the screen: show it straight away.
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const place = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!show || near) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true);
      },
      { rootMargin: "400px 0px" },
    );
    if (place.current) observer.observe(place.current);
    return () => observer.disconnect();
  }, [show, near]);

  if (!show) return null;
  return near ? <LaunchablePools factory={factory} /> : <div ref={place} />;
}
