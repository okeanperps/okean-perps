import type { Metadata } from "next";
import { AppLink as Link } from "@/components/AppLink";
import { HomeMarkets } from "@/components/landing/HomeMarkets";
import { HowItWorks, FeatureGrid, Faq, TierCards } from "@/components/landing/LandingParts";
import { LossWaterfall } from "@/components/landing/LossWaterfall";
import { OceanHero } from "@/components/landing/OceanHero";
import { PriceCapDiagram } from "@/components/landing/PriceCapDiagram";
import { Reveal } from "@/components/landing/Reveal";
import styles from "@/components/landing/landing.module.css";
import { PerNetwork } from "@/components/perNetwork";
import { Stable } from "@/components/Stable";
import { factoryFor } from "@/lib/contracts";

// The landing page keeps the site's own title, description and share card from the layout.
export const metadata: Metadata = { alternates: { canonical: "/" } };

const FACTS = [
  <>
    <Stable capital /> margin
  </>,
  "2 preset tiers",
  "30-min time-averaged prices",
  "No admin keys",
];

function SectionHead({
  id,
  eyebrow,
  title,
  lede,
}: {
  id: string;
  eyebrow: string;
  title: string;
  lede?: string;
}) {
  return (
    <header className={styles.sectionHead}>
      <p className={`num ${styles.eyebrow}`}>{eyebrow}</p>
      <h2 id={id}>{title}</h2>
      {lede && <p className={styles.lede}>{lede}</p>}
    </header>
  );
}

export default function HomePage() {
  return (
    <div className={styles.landing}>
      <OceanHero />

      <ul className={`num ${styles.strip}`} aria-label="At a glance">
        {FACTS.map((fact, i) => (
          <li key={i}>{fact}</li>
        ))}
      </ul>

      <div className={styles.body}>
        <Reveal labelledBy="push-title" className={styles.split}>
          <SectionHead
            id="push-title"
            eyebrow="Pricing"
            title="Prices you can’t push"
            lede="Each market reads one pool, pinned when it launched, and never prices from the pool’s spot price."
          />
          <PriceCapDiagram />
        </Reveal>

        <Reveal labelledBy="loss-title" className={styles.split}>
          <SectionHead
            id="loss-title"
            eyebrow="Risk"
            title="Where losses go"
            lede="When a trader’s loss is larger than their margin, it is covered layer by layer, always in this order."
          />
          <LossWaterfall />
        </Reveal>

        <Reveal labelledBy="how-title">
          <SectionHead id="how-title" eyebrow="How it works" title="Launch, trade or back" />
          <HowItWorks />
        </Reveal>

        <Reveal labelledBy="runes-title">
          <div className={styles.teaser}>
            <p className={`num ${styles.eyebrow}`}>Runes</p>
            <h2 id="runes-title">Etch it. Mint it. Long it.</h2>
            <p>
              Launch a token the way runes are etched: anyone can mint it at the same price, and
              once it mints out, its pool opens and a perp market follows.
            </p>
            <Link href="/runes/" className={styles.ctaSecondary}>
              See the mint board
            </Link>
          </div>
        </Reveal>

        <Reveal labelledBy="tiers-title" className={styles.tierSection}>
          <SectionHead
            id="tiers-title"
            eyebrow="Tiers"
            title="Two preset tiers"
            lede="A market launches on a tier, never with risk settings of its own."
          />
          <TierCards />
        </Reveal>

        <Reveal labelledBy="features-title">
          <SectionHead id="features-title" eyebrow="Built in" title="What every market has" />
          <FeatureGrid />
        </Reveal>

        <Reveal as="div" className={styles.markets}>
          <PerNetwork render={(network) => <HomeMarkets factory={factoryFor(network.KEY)} />} />
        </Reveal>

        <Reveal labelledBy="faq-title">
          <SectionHead id="faq-title" eyebrow="Questions" title="Good to know" />
          <Faq />
        </Reveal>
      </div>
    </div>
  );
}
