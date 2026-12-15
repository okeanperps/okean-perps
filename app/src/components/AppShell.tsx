import { AppLink as Link } from "@/components/AppLink";
import { Suspense, type ReactNode } from "react";
import { ConnectButton } from "./ConnectButton";
import { BrandLockup } from "./Logo";
import { NavLinks } from "./NavLinks";
import { NetworkBanner } from "./NetworkBanner";
import { NetworkSwitch } from "./NetworkSwitch";
import { DemoNetworkFromLink } from "./DemoNetworkFromLink";
import { CHAINS_LABEL, DEMO_NETWORK_KEYS, IS_TESTNET } from "@/lib/network";
import { Pill } from "./Pill";
import { PointerEffects } from "./PointerEffects";
import { RiskText } from "./RiskNotice";
import { ThemeToggle } from "./ThemeToggle";
import { GitHubLink } from "./GitHubLink";
import { XLink } from "./XLink";
import styles from "./AppShell.module.css";

const FOOTER_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/docs/", label: "Docs" },
  { href: "/markets/", label: "Markets" },
  { href: "/vault/", label: "Vaults" },
  { href: "/launch/", label: "Launch a market" },
  { href: "/runes/", label: "Runes" },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <div className="page-backdrop" aria-hidden="true" />
      <a href="#main" className={styles.skipLink}>
        Skip to content
      </a>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>
          <BrandLockup />
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          <NavLinks />
        </nav>
        <div className={styles.actions}>
          {IS_TESTNET && <Pill tone="accent">Testnet</Pill>}
          <Suspense>
            <NetworkSwitch />
            <XLink />
            <GitHubLink />
            <ThemeToggle />
            <ConnectButton />
          </Suspense>
        </div>
      </header>
      <Suspense>
        {DEMO_NETWORK_KEYS.length > 0 && <DemoNetworkFromLink />}
        <NetworkBanner />
      </Suspense>
      <main id="main" className={styles.main}>
        <Suspense>{children}</Suspense>
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerBrand}>
          <Link href="/" className={styles.brand}>
            <BrandLockup size={24} />
          </Link>
          <span>Built on {CHAINS_LABEL}</span>
          <div className={styles.footerSocial}>
            <XLink />
            <GitHubLink />
          </div>
        </div>
        <nav aria-label="Footer" className={styles.footerNav}>
          {FOOTER_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={styles.footerLink}>
              {link.label}
            </Link>
          ))}
        </nav>
        {IS_TESTNET ? (
          <span>Elysium testnet only. Test USDC has no value.</span>
        ) : (
          <span className={styles.risk}>
            <RiskText />
          </span>
        )}
      </footer>
      <Suspense>
        <PointerEffects />
      </Suspense>
    </div>
  );
}
