"use client";

import { useSyncExternalStore } from "react";
import { NO_PRIVY, privyState, subscribePrivy, type PrivyState } from "@/lib/privy";

/** Whether Privy is wanted, loaded and ready, and whether a login is waiting for it. */
export function usePrivyState(): PrivyState {
  return useSyncExternalStore(subscribePrivy, privyState, () => NO_PRIVY);
}
