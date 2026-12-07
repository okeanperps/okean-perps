/**
 * The Okean Perps mark: an open ring, the world-ocean that circles everything, around a single
 * wave. One colour, drawn on a 32-unit grid so it stays legible at 16 px. The header logo, the
 * tab icons (/icon.svg and /favicon.ico, src/lib/icons.tsx) and the app icon all draw these same
 * two paths.
 */
export const MARK_VIEWBOX = "0 0 32 32";

/** The ring: radius 13.5 around the centre, open at the top right. Stroked, round ends. */
export const MARK_RING = "M28.69 11.38A13.5 13.5 0 1 1 22.75 4.31";
export const MARK_RING_WIDTH = 3;

/** The wave: the lower part of a radius-9 disc, under a crest on the left. Filled. */
export const MARK_WAVE =
  "M7.06 17C9.3 12.8 12.6 12.8 15 16.2S21.3 20.3 24.99 15.5A9 9 0 0 1 7.06 17Z";

/** The theme colours the static icons use, from the dark and light blocks of globals.css. */
export const BRAND_COLOURS = {
  dark: { background: "#0a0f19", mark: "#40c1bd" },
  light: { background: "#f8f7f4", mark: "#006967" },
} as const;

/**
 * The share card's colours: the light theme of globals.css in hex, which the image renderer
 * reads (it has no oklch). Background and accent match BRAND_COLOURS.light.
 */
export const SHARE_CARD_COLOURS = {
  background: BRAND_COLOURS.light.background,
  accent: BRAND_COLOURS.light.mark,
  ink: "#18181b",
  inkMuted: "#525259",
  line: "#d6d4ce",
} as const;
