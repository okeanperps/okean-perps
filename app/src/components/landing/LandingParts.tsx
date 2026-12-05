import type { ReactNode } from "react";
import { CHAINS_LABEL, HAS_TEST_TOOLS } from "@/lib/network";
import { ChainFamily, GasToken } from "../NetworkName";
import { Pill } from "../Pill";
import { Stable } from "../Stable";
import {
  BackIcon,
  CoreIcon,
  ExitIcon,
  LaunchIcon,
  MarginIcon,
  SealedIcon,
  SteadyPriceIcon,
  TiersIcon,
  TradeIcon,
} from "./icons";
import styles from "./landing.module.css";

const STEPS: ReadonlyArray<{ title: string; body: ReactNode; icon: ReactNode }> = [
  {
    title: "Launch",
    body: (
      <>
        Pick a token with a <Stable /> pool on <ChainFamily />, register the pool, and launch a
        market on a preset tier with a creator stake.
      </>
    ),
    icon: <LaunchIcon />,
  },
  {
    title: "Trade",
    body: (
      <>
        Go long or short with <Stable /> margin. See the fill, fees and liquidation price before you
        sign, and close any time.
      </>
    ),
    icon: <TradeIcon />,
  },
  {
    title: "Back",
    body: (
      <>
        Deposit <Stable /> into a market’s vault to take the other side of its traders and earn part
        of its fees and funding.
      </>
    ),
    icon: <BackIcon />,
  },
];

export function HowItWorks() {
  return (
    <ol className={styles.steps}>
      {STEPS.map((step, i) => (
        <li key={step.title} className={styles.stepCard}>
          {step.icon}
          <h3>
            <span className={`num ${styles.stepIndex}`}>{String(i + 1).padStart(2, "0")}</span>
            {step.title}
          </h3>
          <p>{step.body}</p>
        </li>
      ))}
    </ol>
  );
}

const TIERS: ReadonlyArray<{ name: string; tag: string; points: string[] }> = [
  {
    name: "Guarded",
    tag: "Newer pools",
    points: [
      "Pools from 24 hours old",
      "Smaller open-interest caps",
      "Lower leverage and a smaller creator stake",
      "Tighter limit on each price update",
    ],
  },
  {
    name: "Standard",
    tag: "Deeper pools",
    points: [
      "Pools from 7 days old",
      "Deeper pools only",
      "Larger open-interest caps",
      "Higher leverage, backed by a larger creator stake",
    ],
  },
];

export function TierCards() {
  return (
    <ul className={styles.tiers}>
      {TIERS.map((tier) => (
        <li key={tier.name} className={styles.tierCard}>
          <div className={styles.tierHead}>
            <h3>{tier.name}</h3>
            <Pill>{tier.tag}</Pill>
          </div>
          <ul className={styles.tierPoints}>
            {tier.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const FEATURES: ReadonlyArray<{
  key: string;
  title: ReactNode;
  body: ReactNode;
  icon: ReactNode;
  coming?: boolean;
}> = [
  {
    key: "margin",
    title: (
      <>
        Margin in <Stable />
      </>
    ),
    body: (
      <>
        You post <Stable /> on <ChainFamily />, never the token you trade, so your collateral holds
        its value when the token moves.
      </>
    ),
    icon: <MarginIcon />,
  },
  {
    key: "prices",
    title: "Prices you can’t push",
    body: "Every price is time-averaged from the market’s pinned pool, capped per update, and paired with a size limit tied to what it costs to move the pool.",
    icon: <SteadyPriceIcon />,
  },
  {
    key: "exit",
    title: "Exit any time",
    body: "Closing a position and withdrawing free margin need no bot, no admin and no whitelist.",
    icon: <ExitIcon />,
  },
  {
    key: "sealed",
    title: "Every market sealed",
    body: "Each market has its own vault and insurance fund. Nothing in one market can touch another.",
    icon: <SealedIcon />,
  },
  {
    key: "tiers",
    title: "Fixed risk tiers",
    body: "Markets launch on preset tiers only, so nobody can launch one with unsafe settings.",
    icon: <TiersIcon />,
  },
  {
    key: "hypercore",
    title: "HyperCore pricing",
    body: "Markets for HyperCore assets, priced from HyperCore through Elysium, once that price feed is live.",
    icon: <CoreIcon />,
    coming: true,
  },
];

export function FeatureGrid() {
  return (
    <ul className={styles.features}>
      {FEATURES.map((feature) => (
        <li key={feature.key} className={styles.feature}>
          {feature.icon}
          <h3>
            {feature.title}
            {feature.coming && <Pill tone="warn">Coming</Pill>}
          </h3>
          <p>{feature.body}</p>
        </li>
      ))}
    </ul>
  );
}

const QUESTIONS: ReadonlyArray<{ q: string; a: ReactNode }> = [
  {
    q: "What is Okean Perps?",
    a: (
      <>
        Perpetual markets for tokens on {CHAINS_LABEL}. Anyone can launch a market on a token’s{" "}
        <Stable /> pool, on one of two preset tiers. Traders go long or short with <Stable />{" "}
        margin, and each market has its own vault that takes the other side.
      </>
    ),
  },
  {
    q: "What do I need to start?",
    a: HAS_TEST_TOOLS ? (
      "A browser wallet on Elysium testnet, HYPE for gas from the Elysium testnet faucet, and test USDC from the test tokens page. Test USDC has no value."
    ) : (
      <>
        A browser wallet on <ChainFamily />, <GasToken /> for gas, and <Stable /> on <ChainFamily />{" "}
        for margin.
      </>
    ),
  },
  {
    q: "Where does a market’s price come from?",
    a: "From the market’s own pool, pinned at launch: a 30-minute time-average, which each update may move only a capped step. New positions are also checked against a 5-minute average.",
  },
  {
    q: "Can I always get out?",
    a: "Closing a position works in every price state, and free margin can be withdrawn at any time. Neither needs a bot or an admin, and no contract has an owner who could stop them.",
  },
  {
    q: "What happens when I back a vault?",
    a: (
      <>
        Your <Stable /> takes the other side of the market’s traders, after its insurance and the
        creator’s stake, and earns part of every trading fee. Withdrawals are requested first and
        open after a 24-hour cooldown, for 48 hours, up to the capital not backing open positions.
      </>
    ),
  },
];

export function Faq() {
  return (
    <div className={styles.faq}>
      {QUESTIONS.map(({ q, a }) => (
        <details key={q} className={styles.question}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
}
