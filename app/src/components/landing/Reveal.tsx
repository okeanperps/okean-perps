"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "@/lib/motion";
import styles from "./landing.module.css";

/**
 * A section that fades and slides in the first time it scrolls into view. It renders visible:
 * only a section still below the fold once the page runs is hidden, and only until it is seen,
 * so nothing stays hidden without scripts or for reduced motion.
 */
export function Reveal({
  children,
  className,
  labelledBy,
  as = "section",
}: {
  children: ReactNode;
  className?: string;
  labelledBy?: string;
  /** "div" when the child is a section of its own. */
  as?: "section" | "div";
}) {
  const ref = useRef<HTMLElement & HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (prefersReducedMotion()) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.classList.add(styles.revealWait!);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        el.classList.add(styles.revealIn!);
        el.classList.remove(styles.revealWait!);
        observer.disconnect();
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const Tag = as;
  return (
    <Tag
      ref={ref}
      className={`${styles.section} ${className ?? ""}`}
      aria-labelledby={as === "section" ? labelledBy : undefined}
    >
      {children}
    </Tag>
  );
}
