import type { ReactNode } from "react";
import styles from "./Pill.module.css";

export type PillTone = "neutral" | "accent" | "long" | "short" | "warn";

export function Pill({ tone = "neutral", children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={`${styles.pill} ${styles[tone]}`}>{children}</span>;
}
