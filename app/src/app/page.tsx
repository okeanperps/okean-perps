import { HeroArt } from "@/components/HeroArt";
import { MarketsSection } from "@/components/MarketsSection";
import { Pill } from "@/components/Pill";
import { deployments } from "@/lib/contracts";
import styles from "./page.module.css";

const FEATURES: ReadonlyArray<{ title: string; body: string; coming?: boolean }> = [
  {
    title: "Margin in USDC",
    body: "You post USDC on Elysium, never the token you trade, so your collateral holds its value when the token moves.",
  },
  {
    title: "Prices you can’t push",
    body: "Every price is time-averaged from the market’s pinned pool, capped per update, and paired with a size limit tied to what it costs to move the pool.",
  },
  {
    title: "Exit any time",
    body: "Closing a position and withdrawing free margin need no bot, no admin and no whitelist.",
  },
  {
    title: "Every market sealed",
    body: "Each market has its own vault and insurance fund. Nothing in one market can touch another.",
  },
  {
    title: "Fixed risk tiers",
    body: "Markets launch on preset tiers only, so nobody can launch one with unsafe settings.",
  },
  {
    title: "HyperCore pricing",
    body: "Markets for HyperCore assets, priced from HyperCore through Elysium, once that price feed is live.",
    coming: true,
  },
];

export default function HomePage() {
  return (
    <>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.heroArt}>
          <HeroArt />
        </div>
        <div className={styles.heroText}>
          <div className={styles.pills}>
            <Pill tone="accent">Testnet live</Pill>
            <Pill>Built on Elysium</Pill>
          </div>
          <h1 id="hero-title">Perpetual markets for Elysium tokens</h1>
          <p className={styles.lead}>
            Anyone can launch a market on a fixed risk tier. Trade long or short with USDC margin,
            or back a market&rsquo;s vault and earn its fees and funding.
          </p>
        </div>
      </section>

      <MarketsSection factory={deployments.contracts.MarketFactory} />

      <section aria-labelledby="features-title" className={styles.features}>
        <h2 id="features-title" className={styles.sectionTitle}>
          How it works
        </h2>
        <ul className={styles.featureGrid}>
          {FEATURES.map((feature) => (
            <li key={feature.title} className={styles.feature}>
              <h3>
                {feature.title}
                {feature.coming && <Pill tone="warn">Coming</Pill>}
              </h3>
              <p>{feature.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
