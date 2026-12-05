"use client";

import { useSyncExternalStore } from "react";
import styles from "./AppShell.module.css";

export const THEME_KEY = "okean-theme";
type Theme = "light" | "dark";

// The theme lives on <html data-theme>, set before first paint by the inline script in the
// layout; the toggle reads it from there and watches it for changes.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

// Dark unless the visitor chose light: anything else on the attribute reads as dark.
function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function ThemeToggle() {
  const theme = useSyncExternalStore<Theme | null>(subscribe, currentTheme, () => null);
  const next: Theme = theme === "dark" ? "light" : "dark";

  function toggle() {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage can be blocked; the theme still applies for this visit.
    }
  }

  return (
    <button
      type="button"
      className={styles.iconButton}
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      disabled={theme === null}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {theme === "dark" ? (
          <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="4.5" />
            <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
          </g>
        ) : (
          <path
            d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </button>
  );
}

/** The theme every visitor starts in, whatever their system setting. */
export const DEFAULT_THEME: Theme = "dark";

/**
 * Runs before first paint. The page is served already dark (the layout sets the attribute), so
 * this only moves a visitor who chose light with the toggle; nothing else is consulted.
 */
export const themeInitScript = `(function(){var d=document.documentElement;try{d.dataset.theme=localStorage.getItem("${THEME_KEY}")==="light"?"light":"${DEFAULT_THEME}"}catch(e){d.dataset.theme="${DEFAULT_THEME}"}})();`;
