import type { Metadata } from "next";
import { AppLink as Link } from "@/components/AppLink";
import ui from "@/components/ui.module.css";
import styles from "./not-found.module.css";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

/** Any address the site has no page for, inside the site's own shell and theme. */
export default function NotFound() {
  return (
    <section className={styles.page} aria-labelledby="not-found-title">
      <h1 id="not-found-title">Page not found</h1>
      <p>There is no page at this address. It may have moved.</p>
      <div className={styles.links}>
        <Link href="/markets/" className={`${ui.button} btn-primary`}>
          Markets
        </Link>
        <Link href="/docs/" className={`${ui.buttonQuiet} btn-secondary`}>
          Docs
        </Link>
      </div>
    </section>
  );
}
