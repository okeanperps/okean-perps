"use client";

import { useEffect } from "react";
import { AppLink as Link } from "@/components/AppLink";
import ui from "./ui.module.css";

/** Where `/trade/` went: the same query at `/markets/`, without a history entry for the old page. */
export function marketsUrl(search: string, hash: string): string {
  return `/markets/${search}${hash}`;
}

/** Sends a visitor who followed an old `/trade/` link to the markets page, with the same query. */
export function MovedToMarkets() {
  useEffect(() => {
    window.location.replace(marketsUrl(window.location.search, window.location.hash));
  }, []);
  return (
    <>
      {/* Runs as soon as the page is read, before the app's code loads; the effect above is the
          fallback. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `location.replace("/markets/"+location.search+location.hash)`,
        }}
      />
      <p className={ui.empty} role="status">
        Trading moved to <Link href="/markets/">Markets</Link>. Taking you there&hellip;
      </p>
    </>
  );
}
