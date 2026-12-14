import type { Metadata } from "next";
import { AppLink as Link } from "@/components/AppLink";
import { EarningsSlot } from "@/components/EarningsSlot";
import styles from "@/components/EarningsView.module.css";
import { PerNetwork } from "@/components/perNetwork";
import { factoryFor } from "@/lib/contracts";
import { DOCS_TERMS as T, percent } from "@/lib/docsTerms";
import { DEMO_NETWORK_KEYS } from "@/lib/network";
import { pageMetadata } from "@/lib/site";

const split = T.feeSplitBps;

/** The demo networks with a deployment, whose earnings follow the network's own. */
const DEMO_DEPLOYED = DEMO_NETWORK_KEYS.filter((key) => factoryFor(key) !== null);

export const metadata: Metadata = pageMetadata(
  "Creator earnings",
  `Launching an Okean Perps market earns its creator ${percent(split.creator)} of that market's trading fees: what each market's creator and vault have earned so far.`,
  "/earnings/",
);

export default function EarningsPage() {
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Creator earnings</h1>
        <p className={styles.lede}>
          Launching a market earns its creator {percent(split.creator)} of that market&rsquo;s
          trading fees, while liquidity providers earn {percent(split.vault)} through the
          market&rsquo;s vault.
        </p>
        <p className={styles.split}>
          Of the rest, {percent(split.insurance)} goes to insurance and {percent(split.treasury)} to
          the protocol treasury. Once insurance holds {percent(T.insuranceTargetBps)} of the open
          interest, its share goes to the vault. The vault&rsquo;s share is split between liquidity
          and the creator&rsquo;s stake by their size. <Link href="/launch/">Launch a market</Link>{" "}
          or read the <Link href="/docs/">docs</Link>.
        </p>
      </header>
      <div className={styles.live}>
        <PerNetwork
          render={(network) => (
            <EarningsSlot factory={factoryFor(network.KEY)} demoNetworks={DEMO_DEPLOYED} />
          )}
        />
      </div>
    </div>
  );
}
