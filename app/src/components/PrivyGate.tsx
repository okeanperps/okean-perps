"use client";

import dynamic from "next/dynamic";
import { memo, useEffect, useSyncExternalStore } from "react";
import {
  privyLoadFailed,
  privyWanted,
  restoreSession,
  startPrivy,
  subscribePrivy,
} from "@/lib/privy";

// Privy's code is large: it is fetched only when a visitor connects, or comes back signed in. A
// failed download leaves the page as it is, without Privy, and says so on the connect button.
const PrivyHost = memo(
  dynamic(
    () =>
      import("./PrivyHost").catch(() => {
        privyLoadFailed();
        return { default: () => null };
      }),
    { ssr: false, loading: () => null },
  ),
);

/**
 * Mounts Privy once it is wanted. A visitor signed in on an earlier visit gets their login back
 * after the page has settled, so it never competes with the first paint.
 */
export function PrivyGate({ appId }: { appId: string }) {
  // Only whether Privy is wanted: the gate, and Privy under it, never re-render as Privy's state
  // reaches the page.
  const wanted = useSyncExternalStore(subscribePrivy, privyWanted, () => false);

  useEffect(() => {
    // The connect button says it is connecting straight away; Privy loads once the page is idle.
    if (!restoreSession()) return;
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1_500));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => startPrivy(), { timeout: 4_000 });
    return () => cancel(handle);
  }, []);

  return wanted ? <PrivyHost appId={appId} /> : null;
}
