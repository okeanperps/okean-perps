"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { useConnection, useWalletActions } from "@/hooks/useWallet";
import { demoNetworkFor, NETWORKS, type NetworkKey } from "@/lib/network";
import { setPageDemoNetwork } from "@/lib/selectedNetwork";

/** Pages a demo network's link opens: a demo market's trade page and vault, and quantum accounts. */
const DEMO_PAGES = ["/markets", "/vault", "/quantum"];

/**
 * Reads a demo network from the page's link (`?chain=`, on a demo market's trade and vault pages
 * and the quantum account page) and makes the page show it, for that page only. A connected wallet is asked once to switch to
 * that chain; if it declines, the banner below the header offers the switch again.
 */
export function DemoNetworkFromLink() {
  const params = useSearchParams();
  const path = usePathname() ?? "";
  const connection = useConnection();
  const actions = useWalletActions();
  const chain = params?.get("chain");
  const key =
    chain && DEMO_PAGES.some((page) => path.startsWith(page))
      ? demoNetworkFor(Number(chain))
      : null;

  useEffect(() => {
    setPageDemoNetwork(key);
  }, [key]);
  useEffect(() => () => setPageDemoNetwork(null), []);

  const asked = useRef<NetworkKey | null>(null);
  const chainId = connection.status === "connected" ? connection.chainId : null;
  const { switchToSelected } = actions;
  useEffect(() => {
    if (key === null) {
      asked.current = null;
      return;
    }
    if (chainId === null || chainId === NETWORKS[key].CHAIN_ID || asked.current === key) return;
    asked.current = key;
    void switchToSelected();
  }, [key, chainId, switchToSelected]);

  return null;
}
