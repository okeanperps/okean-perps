import styles from "./VaultView.module.css";

/** The vaults page's heading, the same whether the list is loading, live or in preview. */
export function VaultsHead() {
  return (
    <header className={styles.head}>
      <h1>Vaults</h1>
      <p className={styles.lede}>
        Each market has its own vault. Its creator&rsquo;s stake and its liquidity providers take
        the other side of traders&rsquo; positions, and earn part of every trading fee.
      </p>
    </header>
  );
}
