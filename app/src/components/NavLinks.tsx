"use client";

import { AppLink as Link } from "@/components/AppLink";
import { usePathname } from "next/navigation";
import { HAS_TEST_TOOLS } from "@/lib/network";
import styles from "./AppShell.module.css";

export const NAV_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/markets/", label: "Markets" },
  { href: "/vault/", label: "Vaults" },
  { href: "/portfolio/", label: "Portfolio" },
  { href: "/launch/", label: "Launch" },
  { href: "/runes/", label: "Runes" },
  { href: "/earnings/", label: "Earnings" },
  { href: "/docs/", label: "Docs" },
  // Test tools exist on testnet only.
  ...(HAS_TEST_TOOLS ? [{ href: "/test-tokens/", label: "Test tokens" }] : []),
];

function isCurrent(pathname: string, href: string) {
  const trim = (p: string) => p.replace(/\/+$/, "") || "/";
  return trim(pathname) === trim(href);
}

export function NavLinks() {
  const pathname = usePathname() ?? "";
  return (
    <>
      {NAV_LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={styles.navLink}
          aria-current={isCurrent(pathname, link.href) ? "page" : undefined}
        >
          {link.label}
        </Link>
      ))}
    </>
  );
}
