import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";
import { DEFAULT_THEME, themeInitScript } from "@/components/ThemeToggle";
import { BRAND_COLOURS } from "@/lib/brand";
import { factoriesByNetwork } from "@/lib/contracts";
import { SITE_METADATA } from "@/lib/site";
import { mono, sans } from "./fonts";

export const metadata: Metadata = {
  ...SITE_METADATA,
  // Listed here, so every page links them: the tab icon as SVG and as favicon.ico (16, 32 and
  // 48 px), and the home-screen icon, all drawn from the logo mark at build time.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: { url: "/apple-icon.png", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Every visit starts in the light theme, whatever the system setting.
  themeColor: BRAND_COLOURS.light.background,
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Served light, so the first paint is never dark; the inline script moves only a visitor who
    // chose dark. The attribute then differs from the server's, which hydration must accept.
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
