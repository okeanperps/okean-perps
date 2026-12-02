import Link from "next/link";
import type { ReactNode } from "react";
import { ConnectButton } from "./ConnectButton";
import { Logo } from "./Logo";
import { NetworkBanner } from "./NetworkBanner";
import { Pill } from "./Pill";
import { ThemeToggle } from "./ThemeToggle";
import styles from "./AppShell.module.css";

export const NAV_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "Markets" },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skipLink}>
        Skip to content
      </a>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>
          <Logo />
          <span>Okean Perps</span>
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          {NAV_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={styles.navLink}>
              {link.label}
            </Link>
          ))}
        </nav>
        <div className={styles.actions}>
          <Pill tone="accent">Testnet</Pill>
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
        <span>Elysium testnet only. Test USDC has no value.</span>
      </footer>
    </div>
  );
}
