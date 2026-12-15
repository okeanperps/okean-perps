import type { Metadata } from "next";
import { CHAINS_LABEL, IS_TESTNET } from "./network";

/** Where the mainnet site lives: links in shared previews and the sitemap are made absolute here. */
export const SITE_URL = "https://www.okeanperps.com";
export const SITE_NAME = "Okean Perps";

/** The project's account on X. */
export const X_HANDLE = "@okeanperps";
export const X_URL = "https://x.com/okeanperps";

/** The project on GitHub, and the two repositories developers build with. */
export const GITHUB_URL = "https://github.com/okeanperps";
export const SDK_REPO_URL = `${GITHUB_URL}/okean-perps-sdk`;
export const DEPLOYMENTS_REPO_URL = `${GITHUB_URL}/okean-perps-deployments`;

/** The one line under the wordmark on the share card, as the landing page puts it. */
export const SHARE_LINE = `Perpetuals for every pool on ${CHAINS_LABEL}`;

/** The site's description, in search results and shared previews. */
export const SITE_DESCRIPTION = `${SHARE_LINE}: launch a market for any token with a dollar stablecoin pool, and trade it long or short.`;

/** The share card, written out at build time by src/app/og-image.png/route.tsx. */
export const SHARE_IMAGE = {
  url: "/og-image.png",
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}: ${SHARE_LINE}.`,
} as const;

/**
 * The pages search engines are pointed to, in the order the sitemap lists them. Test tools, the
 * old trade address and the 404 page are left out.
 */
export const PUBLIC_PAGES = [
  "/",
  "/markets/",
  "/launch/",
  "/runes/",
  "/vault/",
  "/portfolio/",
  "/earnings/",
  "/docs/",
  "/docs/python/",
  "/quantum/",
] as const;
export type PublicPage = (typeof PUBLIC_PAGES)[number];

/** The metadata every page starts from: the share card, X card and, on testnet, noindex. */
export const SITE_METADATA: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  ...shareMetadata(SITE_NAME, SITE_DESCRIPTION, "/"),
  // A testnet build is for trying the app, never for search results.
  ...(IS_TESTNET ? { robots: { index: false, follow: false } } : {}),
};

/** A page's own title and description, in the tab, search results and shared previews alike. */
export function pageMetadata(title: string, description: string, path: PublicPage): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    ...shareMetadata(`${title} | ${SITE_NAME}`, description, path),
  };
}

// Next.js replaces, rather than merges, a parent's Open Graph and X settings, so each page carries
// the whole set, image included.
function shareMetadata(title: string, description: string, path: PublicPage): Metadata {
  return {
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      url: path,
      images: [SHARE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      site: X_HANDLE,
      title,
      description,
      images: [SHARE_IMAGE],
    },
  };
}
