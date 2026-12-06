import type { MetadataRoute } from "next";
import { IS_TESTNET } from "@/lib/network";
import { SITE_URL } from "@/lib/site";

// /robots.txt, written out at build time. The mainnet site is open to search engines and points
// them to its sitemap; a testnet build asks them to stay away.
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  if (IS_TESTNET) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
