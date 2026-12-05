import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";
import { DEFAULT_THEME, themeInitScript } from "@/components/ThemeToggle";
import { BRAND_COLOURS } from "@/lib/brand";
import { factoriesByNetwork } from "@/lib/contracts";
import { CHAINS_LABEL } from "@/lib/network";
import { mono, sans } from "./fonts";

export const metadata: Metadata = {
  title: { default: "Okean Perps", template: "%s | Okean Perps" },
  description: `Permissionless perpetual markets for tokens on ${CHAINS_LABEL}, with dollar stablecoin margin and fixed risk tiers.`,
  // The favicon comes from src/app/icon.svg; the home-screen icon is rendered from the same mark.
  icons: { apple: { url: "/apple-icon.png", sizes: "180x180", type: "image/png" } },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Every visit starts in the dark theme, whatever the system setting.
  themeColor: BRAND_COLOURS.dark.background,
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Served dark, so the first paint is never light; the inline script moves only a visitor who
    // chose light. The attribute then differs from the server's, which hydration must accept.
    <html
      lang="en"
      data-theme={DEFAULT_THEME}
      className={`${sans.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <Providers factories={factoriesByNetwork}>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
