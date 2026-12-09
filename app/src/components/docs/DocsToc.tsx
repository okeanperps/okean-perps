"use client";

import { useEffect, useState } from "react";
import { AppLink as Link } from "@/components/AppLink";
import styles from "./docs.module.css";

/** One entry of the contents: a section of this page, or, with `href`, another docs page. */
export interface DocsTocEntry {
  id: string;
  title: string;
  href?: string;
}

/**
 * The docs' contents. On wide screens it stays in view beside the text and marks the section
 * being read; on narrow ones it folds behind a button above the text.
 */
export function DocsToc({ sections }: { sections: ReadonlyArray<DocsTocEntry> }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        // The first section in reading order that is in the band near the top of the screen.
        const first = sections.find((s) => visible.has(s.id));
        if (first) setCurrent(first.id);
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    for (const { id } of sections) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [sections]);

  return (
    <nav aria-label="Docs contents" className={styles.toc}>
      <button
        type="button"
        className={styles.tocToggle}
        aria-expanded={open}
        aria-controls="docs-contents"
        onClick={() => setOpen((o) => !o)}
      >
        Contents
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" />
        </svg>
      </button>
      <p className={styles.tocTitle} aria-hidden="true">
        On this page
      </p>
      <ol id="docs-contents" className={styles.tocList} data-open={open}>
        {sections.map((s) => (
          <li key={s.id}>
            {s.href ? (
              <Link href={s.href} className={styles.tocLink}>
                {s.title}
              </Link>
            ) : (
              <a
                href={`#${s.id}`}
                className={styles.tocLink}
                aria-current={current === s.id ? "location" : undefined}
                onClick={() => setOpen(false)}
              >
                {s.title}
              </a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
