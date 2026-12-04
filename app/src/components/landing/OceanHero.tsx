"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useCallback, useState } from "react";
import { IS_TESTNET } from "@/lib/network";
import { Pill } from "../Pill";
import { OceanCanvas, useReducedMotion } from "./OceanCanvas";
import { OceanStatic } from "./OceanStatic";
import { HERO_WORDS, WordCycle } from "./WordCycle";
import styles from "./landing.module.css";

/**
 * The first screen: the rolling ocean behind the headline. The static drawing shows until the
 * canvas has painted its first frame, and stays for readers who ask for reduced motion.
 */
export function OceanHero() {
  const reduced = useReducedMotion();
  const [live, setLive] = useState(false);
  const ready = useCallback(() => setLive(true), []);

  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.sea} aria-hidden="true">
        <OceanStatic className={`${styles.seaLayer} ${live ? styles.hidden : ""}`} />
        {reduced === false && (
          <OceanCanvas
            className={`${styles.seaLayer} ${live ? "" : styles.hidden}`}
            onReady={ready}
          />
        )}
      </div>
      <div className={styles.heroText}>
        <div className={styles.pills}>
          {IS_TESTNET && <Pill tone="accent">Testnet</Pill>}
          <Pill>Built on Elysium</Pill>
        </div>
        <h1 id="hero-title" className={styles.headline}>
          <span className={styles.visuallyHidden}>
            Perpetuals for every {HERO_WORDS.slice(0, -1).join(", ")} and {HERO_WORDS.at(-1)} on
            Elysium
          </span>
          <span aria-hidden="true">
            Perpetuals for every <WordCycle /> on Elysium
          </span>
        </h1>
        <p className={styles.subhead}>
          Launch a market on a token&rsquo;s USDC pool, or trade one long or short with USDC margin.
        </p>
        <div className={styles.ctas}>
          <Link href="/trade/" className={styles.ctaPrimary}>
            Trade
          </Link>
          <Link href="/launch/" className={styles.ctaSecondary}>
            Launch a market
          </Link>
        </div>
      </div>
    </section>
  );
}
