"use client";

import { useEffect, useState } from "react";

/** Current UTC time in seconds, refreshed every `ms`. */
export function useNow(ms: number): bigint {
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
