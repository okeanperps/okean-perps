import localFont from "next/font/local";

// The site's two faces, served from the build and preloaded on every page, so text is laid out
// once in its own face rather than again when a font arrives. The sans face's fallback is sized
// to match it. Latin only: other characters fall back to the system face.
export const sans = localFont({
  src: "../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  weight: "100 1000",
  style: "normal",
  display: "swap",
  variable: "--font-dm-sans",
  fallback: ["system-ui", "sans-serif"],
  adjustFontFallback: "Arial",
});

export const mono = localFont({
  src: [
    {
      path: "../../node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../node_modules/@fontsource/dm-mono/files/dm-mono-latin-500-normal.woff2",
      weight: "500",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-dm-mono",
  fallback: ["ui-monospace", "monospace"],
  adjustFontFallback: false,
});
