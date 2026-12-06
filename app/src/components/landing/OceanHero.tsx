"use client";

import { AppLink as Link } from "@/components/AppLink";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { CHAINS_LABEL, IS_TESTNET } from "@/lib/network";
import { Stable } from "../Stable";
import { Pill } from "../Pill";
import { OceanStatic } from "./OceanStatic";
import { useReducedMotion } from "./useReducedMotion";
import { HERO_WORDS, WordCycle } from "./WordCycle";
import styles from "./landing.module.css";

// The canvas and its wave maths are not part of the page's start-up: they load when it wakes.
const OceanCanvas = dynamic(() => import("./OceanCanvas").then((m) => m.OceanCanvas), {
  ssr: false,
});

/** What counts as the visitor turning to the page: any pointer, touch, scroll or key. */
const ENGAGE_EVENTS = ["pointermove", "pointerdown", "touchstart", "wheel", "scroll", "keydown"];

/**
 * Calls `wake` once the page has loaded and the browser is idle, and the visitor has turned to the
 * page, in either order. Until then the still drawing stays: on a light page, a sea already moving
 * while the page loads reads as the page still drawing itself.
 */
function afterLoadIdleAndEngaged(wake: () => void): () => void {
  let idle = 0;
  let timer = 0;
  let settled = false;
  let engaged = false;
  const tryWake = () => {
    if (settled && engaged) wake();
  };
  const onSettled = () => {
    settled = true;
    tryWake();
  };
  const onEngaged = () => {
    for (const name of ENGAGE_EVENTS) window.removeEventListener(name, onEngaged);
    engaged = true;
    tryWake();
  };
  const whenIdle = () => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(onSettled, { timeout: 2000 });
    else timer = window.setTimeout(onSettled, 300);
  };
  for (const name of ENGAGE_EVENTS) {
    window.addEventListener(name, onEngaged, { passive: true, once: true });
  }
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
  return () => {
    window.removeEventListener("load", whenIdle);
    for (const name of ENGAGE_EVENTS) window.removeEventListener(name, onEngaged);
    if (idle && window.cancelIdleCallback) window.cancelIdleCallback(idle);
    window.clearTimeout(timer);
  };
}

/**
 * The first screen: the rolling ocean behind the headline. The static drawing is the first paint;
 * the canvas replaces it after its first frame, once the page has loaded and gone idle and the
 * visitor has moved, touched, scrolled or pressed a key. Readers
 * who ask for reduced motion keep the static drawing and never load the canvas.
 */
export function OceanHero() {
  const reduced = useReducedMotion();
  const [awake, setAwake] = useState(false);
  const [live, setLive] = useState(false);
  const ready = useCallback(() => setLive(true), []);

  useEffect(() => {
    if (reduced !== false) return;
    return afterLoadIdleAndEngaged(() => setAwake(true));
  }, [reduced]);

  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.sea} aria-hidden="true">
        <OceanStatic
          className={`${styles.seaLayer} ${styles.seaWide} ${live ? styles.hidden : ""}`}
        />
        <OceanStatic
          shape="narrow"
          className={`${styles.seaLayer} ${styles.seaNarrow} ${live ? styles.hidden : ""}`}
        />
        {reduced === false && awake && (
          <OceanCanvas
            className={`${styles.seaLayer} ${live ? "" : styles.hidden}`}
            onReady={ready}
          />
        )}
      </div>
      <div className={styles.heroText}>
        <div className={styles.pills}>
          {IS_TESTNET && <Pill tone="accent">Testnet</Pill>}
          <Pill>Built on {CHAINS_LABEL}</Pill>
        </div>
        <h1 id="hero-title" className={styles.headline}>
          <span className={styles.visuallyHidden}>
            Perpetuals for every {HERO_WORDS.slice(0, -1).join(", ")} and {HERO_WORDS.at(-1)} on{" "}
            {CHAINS_LABEL}
          </span>
          <span aria-hidden="true">
            Perpetuals for every <WordCycle /> on {CHAINS_LABEL}
          </span>
        </h1>
        <p className={styles.subhead}>
          Launch a market on a token&rsquo;s <Stable /> pool, or trade one long or short with{" "}
          <Stable /> margin.
        </p>
        <div className={styles.ctas}>
          <Link href="/markets/" className={styles.ctaPrimary}>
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
