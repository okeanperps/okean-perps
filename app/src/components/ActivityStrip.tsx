"use client";

import dynamic from "next/dynamic";
import type { Address } from "viem";
import { useNetwork } from "@/hooks/useNetwork";
import { indexerConfigured } from "@/lib/indexer";
import type { ActivityPlace } from "./ActivityFeed";
import styles from "./ActivityFeed.module.css";

function Placeholder() {
  return (
    <section aria-labelledby="activity-title" className={styles.feed}>
      <div className={styles.head}>
        <span className={styles.live} aria-hidden="true" />
        <h2 id="activity-title">Happening now</h2>
      </div>
      <p className={styles.note} role="status">
        Reading the latest activity&hellip;
      </p>
    </section>
  );
}

// The feed and its polling load after the page, so they stay out of its first load.
const ActivityFeed = dynamic(() => import("./ActivityFeed").then((m) => m.ActivityFeed), {
  ssr: false,
  loading: Placeholder,
});

/**
 * The "Happening now" strip for the selected network. Without an indexer for it, the home page
 * shows nothing and the markets page a line saying so; the feed's code is not loaded either way.
 */
export function ActivityStrip({ factory, place }: { factory: Address; place: ActivityPlace }) {
  const network = useNetwork().KEY;
  if (!indexerConfigured(network)) {
    return place === "home" ? null : (
      <p className={styles.note}>Live activity is not available yet.</p>
    );
  }
  return <ActivityFeed factory={factory} place={place} />;
}
