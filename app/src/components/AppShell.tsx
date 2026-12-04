import { AppLink as Link } from "@/components/AppLink";
import type { ReactNode } from "react";
import { ConnectButton } from "./ConnectButton";
import { Logo } from "./Logo";
import { NavLinks } from "./NavLinks";
import { NetworkBanner } from "./NetworkBanner";
import { IS_TESTNET, RISK_NOTICE } from "@/lib/network";
import { Pill } from "./Pill";
import { PointerEffects } from "./PointerEffects";
import { ThemeToggle } from "./ThemeToggle";
import styles from "./AppShell.module.css";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <div className="page-backdrop" aria-hidden="true" />
      <a href="#main" className={styles.skipLink}>
        Skip to content
      </a>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>
          <Logo />
          <span>Okean Perps</span>
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          <NavLinks />
        </nav>
        <div className={styles.actions}>
          {IS_TESTNET && <Pill tone="accent">Testnet</Pill>}
          <ThemeToggle />
          <ConnectButton />
        </div>
      </header>
      <NetworkBanner />
      <main id="main" className={styles.main}>
        {children}
      </main>
      <footer className={styles.footer}>
        <span>Built on Elysium</span>
        {IS_TESTNET ? (
          <span>Elysium testnet only. Test USDC has no value.</span>
        ) : (
          <span className={styles.risk}>{RISK_NOTICE}</span>
        )}
      </footer>
      <PointerEffects />
    </div>
  );
}
