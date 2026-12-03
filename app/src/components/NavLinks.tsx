"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./AppShell.module.css";

export const NAV_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "Markets" },
  { href: "/vault/", label: "Vaults" },
  { href: "/portfolio/", label: "Portfolio" },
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
