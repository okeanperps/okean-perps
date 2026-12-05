"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";
import styles from "./landing.module.css";

export const HERO_WORDS = ["token", "pool", "meme", "launch"] as const;
const EVERY_MS = 2600;

/**
 * One word of the headline that slides up to the next every few seconds; its box eases to the
 * new word's width so the rest of the line follows smoothly. Still for reduced motion.
 */
export function WordCycle() {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  const boxRef = useRef<HTMLSpanElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Fit the box to the first word before the first paint.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const first = wordRefs.current[0];
    if (box && first) box.style.width = `${first.offsetWidth}px`;
  }, []);

  useEffect(() => {
    if (reduced !== false) return;
    let current = 0;
    const id = window.setInterval(() => {
      const next = (current + 1) % HERO_WORDS.length;
      const box = boxRef.current;
      const word = wordRefs.current[next];
      if (box && word) box.style.width = `${word.offsetWidth}px`;
      setPrevious(current);
      setIndex(next);
      current = next;
    }, EVERY_MS);
    return () => window.clearInterval(id);
  }, [reduced]);

  return (
    <span ref={boxRef} className={styles.wordBox}>
      {HERO_WORDS.map((word, i) => (
        <span
          key={word}
          ref={(el) => {
            wordRefs.current[i] = el;
          }}
          className={`${styles.word} ${
            i === index ? styles.wordIn : i === previous ? styles.wordOut : styles.wordWait
          }`}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
