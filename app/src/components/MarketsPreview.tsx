import { AppLink as Link } from "@/components/AppLink";
import { HAS_TEST_TOOLS } from "@/lib/network";
import { DeploymentLabel } from "@/components/NetworkName";
import styles from "./MarketsSection.module.css";

/** The markets list in a build made before the deployment: what will show, and no chain code. */
export function MarketsPreview() {
  return (
    <section aria-labelledby="markets-title" className={styles.section}>
      <div className={styles.head}>
        <h2 id="markets-title">Markets</h2>
      </div>
      <div className={styles.preview}>
        <p className={styles.previewTitle}>
          Markets open when <DeploymentLabel /> goes live.
        </p>
        <p>
          Each market launched then shows here with its live price, open interest, skew, vault and
          insurance.
          {HAS_TEST_TOOLS &&
            " Test USDC and a one-click test token will be ready on the test tokens page."}
        </p>
        {HAS_TEST_TOOLS && (
          <Link href="/test-tokens/" className={styles.previewButton}>
            Get test tokens
          </Link>
        )}
      </div>
    </section>
  );
}
