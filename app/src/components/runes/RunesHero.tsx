import styles from "./Runes.module.css";

/** The Runes page's headline: what a runes launch is, in two sentences, and the credit. */
export function RunesHero() {
  return (
    <header className={styles.hero}>
      <h1>
        Etch it. Mint it. <span className={styles.heroWord}>Long it.</span>
      </h1>
      <p>
        Launch a token the way runes are etched: pick its name and terms, and anyone can mint it at
        the same price, up to the same cap per wallet. Once it mints out its pool opens, and a perp
        market follows after the watch period.
      </p>
      <p className={styles.credit}>
        Runes-style launches, inspired by{" "}
        <a href="https://etchy.fun" target="_blank" rel="noreferrer">
          Etchy
        </a>
        .
      </p>
    </header>
  );
}
