import { X_URL } from "@/lib/site";
import styles from "./AppShell.module.css";

/**
 * The project on X, as an icon button: the current X mark, opening in a new tab. Shown in the
 * header and the footer, beside the GitHub link.
 */
export function XLink() {
  return (
    <a
      href={X_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={styles.iconLink}
      aria-label="Okean Perps on X"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          fill="currentColor"
          d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"
        />
      </svg>
    </a>
  );
}
