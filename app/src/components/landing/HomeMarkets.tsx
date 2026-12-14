"use client";

import dynamic from "next/dynamic";
import type { Address } from "viem";
import { ActivityStrip } from "@/components/ActivityStrip";
import { ChainLabel } from "@/components/NetworkName";
import { MarketsPreview } from "../MarketsPreview";
import styles from "../MarketsSection.module.css";

// The live list and the chain code behind it load after the page, below the first screen.
const MarketsSection = dynamic(() => import("../MarketsSection").then((m) => m.MarketsSection), {
  loading: () => (
    <section aria-labelledby="markets-title" className={styles.section}>
      <div className={styles.head}>
        <h2 id="markets-title">Markets</h2>
      </div>
      <p className={styles.panel} role="status">
        Reading markets from <ChainLabel />
        &hellip;
      </p>
    </section>
  ),
});

/**
 * The home page's markets list: the preview in a build without a deployment, else the latest
 * activity and the live list.
 */
export function HomeMarkets({ factory }: { factory: Address | null }) {
  if (factory === null) return <MarketsPreview />;
  return (
    <>
      <ActivityStrip factory={factory} place="home" />
      <MarketsSection factory={factory} />
    </>
  );
}
