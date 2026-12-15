import type { Metadata } from "next";
import { Suspense } from "react";
import { RunesHero } from "@/components/runes/RunesHero";
import { RunesHome, RunesView } from "@/components/runes/RunesView";
import styles from "@/components/VaultView.module.css";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata(
  "Runes",
  "Etch a token with a name and mint terms, mint it at one price for everyone, and long it once its perp market opens.",
  "/runes/",
);

export default function RunesPage() {
  return (
    <div className={styles.page}>
      <RunesHero />
      {/* The rune to show comes from the link, which a static page reads in the browser. Until
          then the page shows the board and the etch form, as it does without a rune. */}
      <Suspense fallback={<RunesHome />}>
        <RunesView />
      </Suspense>
    </div>
  );
}
