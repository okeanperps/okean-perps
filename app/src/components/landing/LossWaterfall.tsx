import styles from "./landing.module.css";

/** The contracts' loss order, first to last. */
export const LOSS_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  { title: "Trader margin", body: "The losing trader’s own margin pays first." },
  {
    title: "Insurance",
    body: "If the margin runs out, the market’s insurance fund covers what is left.",
  },
  { title: "Creator stake", body: "Next comes the market creator’s first-loss stake." },
  {
    title: "Vault liquidity",
    body: "Then liquidity providers, in proportion to their shares.",
  },
  {
    title: "Haircut on winners",
    body: "Last, winners are paid less, scaled to what the market still holds.",
  },
];

/** A loss falling down the five layers that absorb it, in the order the contracts use. */
export function LossWaterfall() {
  return (
    <ol className={styles.waterfall}>
      {LOSS_STEPS.map((step, i) => (
        <li
          key={step.title}
          className={styles.fall}
          style={{ "--i": i, "--share": `${100 - i * 18}%` } as React.CSSProperties}
        >
          <span className={`num ${styles.fallIndex}`} aria-hidden="true">
            {String(i + 1).padStart(2, "0")}
          </span>
          <div className={styles.fallBody}>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
            <span className={styles.fallTrack} aria-hidden="true">
              <span className={styles.fallFill} />
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}
