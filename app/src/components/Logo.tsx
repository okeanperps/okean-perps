import { MARK_RING, MARK_RING_WIDTH, MARK_VIEWBOX, MARK_WAVE } from "@/lib/brand";
import styles from "./Logo.module.css";

/**
 * The Okean Perps mark, in one colour: the current text colour, which the lockup sets to the
 * theme's accent. Named "Okean Perps" for assistive technology unless `decorative`.
 */
export function Logo({
  size = 28,
  label = "Okean Perps",
  decorative = false,
}: {
  size?: number;
  label?: string;
  decorative?: boolean;
}) {
  const a11y = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": label } as const);
  return (
    <svg
      width={size}
      height={size}
      // `size` is in design pixels (a 16 px root); shown in rem so the mark scales with the page.
      style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}
      viewBox={MARK_VIEWBOX}
      focusable="false"
      {...a11y}
    >
      <path
        d={MARK_RING}
        fill="none"
        stroke="currentColor"
        strokeWidth={MARK_RING_WIDTH}
        strokeLinecap="round"
      />
      <path d={MARK_WAVE} fill="currentColor" />
    </svg>
  );
}

/**
 * The mark with the wordmark. The mark carries the name, so the visible letters are hidden from
 * assistive technology and the lockup is read once, as "Okean Perps".
 */
export function BrandLockup({ size = 28 }: { size?: number }) {
  return (
    <span className={styles.lockup}>
      <span className={styles.mark}>
        <Logo size={size} />
      </span>
      <span className={styles.wordmark} aria-hidden="true">
        Okean<span className={styles.perps}>Perps</span>
      </span>
    </span>
  );
}
