import type { ReactNode } from "react";
import styles from "./landing.module.css";

/** A 48px line-art icon in the current text colour; decorative, so hidden from readers. */
function Icon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      width="48"
      height="48"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`${styles.icon} ${className ?? ""}`}
    >
      {children}
    </svg>
  );
}

export function LaunchIcon() {
  return (
    <Icon className={styles.iconLaunch}>
      <path d="M6 40c4-3 8-3 12 0s8 3 12 0 8-3 12 0" />
      <g className={styles.flag}>
        <path d="M18 34V8" />
        <path d="M18 9h16l-4 5 4 5H18" />
      </g>
    </Icon>
  );
}

export function TradeIcon() {
  return (
    <Icon className={styles.iconTrade}>
      <path d="M6 42h36" />
      <path d="M14 10v28" />
      <rect className={styles.candleA} x="10" y="16" width="8" height="14" rx="1.5" />
      <path d="M32 8v30" />
      <rect className={styles.candleB} x="28" y="14" width="8" height="18" rx="1.5" />
    </Icon>
  );
}

export function BackIcon() {
  return (
    <Icon className={styles.iconBack}>
      <path d="M10 20h28v20a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2z" />
      <path d="M18 20v-4h12v4" />
      <circle className={styles.coin} cx="24" cy="8" r="4" />
      <path d="M17 31h14" />
    </Icon>
  );
}

export function MarginIcon() {
  return (
    <Icon>
      <circle cx="24" cy="24" r="15" />
      <path d="M28 18.5c-1-1.4-2.5-2-4-2-2.5 0-4.5 1.3-4.5 3.5 0 5 9 2.5 9 7.5 0 2.2-2 3.5-4.5 3.5-1.8 0-3.4-.7-4.5-2" />
      <path d="M24 13v3.5M24 31.5V35" />
    </Icon>
  );
}

export function SteadyPriceIcon() {
  return (
    <Icon>
      <path className={styles.iconFaint} d="M6 34h10l3-24 3 24h20" strokeDasharray="2.5 2.5" />
      <path d="M6 36h12v-2h6v-2h6v2h12" />
    </Icon>
  );
}

export function ExitIcon() {
  return (
    <Icon>
      <path d="M22 8H10v32h12" />
      <path d="M20 24h20M33 17l7 7-7 7" />
    </Icon>
  );
}

export function SealedIcon() {
  return (
    <Icon>
      <rect x="6" y="10" width="15" height="13" rx="2" />
      <rect x="27" y="10" width="15" height="13" rx="2" />
      <rect x="6" y="27" width="15" height="13" rx="2" />
      <rect x="27" y="27" width="15" height="13" rx="2" />
    </Icon>
  );
}

export function TiersIcon() {
  return (
    <Icon>
      <path d="M8 14h32M8 24h32M8 34h32" />
      <circle cx="18" cy="14" r="3" />
      <circle cx="30" cy="24" r="3" />
      <circle cx="22" cy="34" r="3" />
    </Icon>
  );
}

export function CoreIcon() {
  return (
    <Icon>
      <path d="M24 6l15 9v18l-15 9-15-9V15z" />
      <circle cx="24" cy="24" r="5" />
    </Icon>
  );
}
