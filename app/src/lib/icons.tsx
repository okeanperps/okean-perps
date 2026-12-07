import { ImageResponse } from "next/og";
import { BRAND_COLOURS, MARK_RING, MARK_RING_WIDTH, MARK_WAVE } from "@/lib/brand";

/**
 * The browser-tab icon: the mark in the dark theme's accent on a rounded tile of the dark
 * background. The tile keeps the mark readable on light and dark tabs alike, and the mark fills
 * most of it so it still reads at 16 px.
 */
export const TAB_ICON_COLOURS = BRAND_COLOURS.dark;

/** The mark's 32-unit grid with 2 units of tile around it. */
const TILE_VIEWBOX = "-2 -2 36 36";
const TILE_RADIUS = 8;

/** The sizes packed into favicon.ico. */
export const FAVICON_SIZES = [16, 32, 48] as const;

/** The tab icon as an SVG document, served at /icon.svg. */
export function tabIconSvg(): string {
  const { background, mark } = TAB_ICON_COLOURS;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${TILE_VIEWBOX}">`,
    `<rect x="-2" y="-2" width="36" height="36" rx="${TILE_RADIUS}" fill="${background}"/>`,
    `<path d="${MARK_RING}" fill="none" stroke="${mark}" stroke-width="${MARK_RING_WIDTH}" stroke-linecap="round"/>`,
    `<path d="${MARK_WAVE}" fill="${mark}"/>`,
    `</svg>`,
    "",
  ].join("\n");
}

/** The tab icon as a PNG of the given size. */
export async function tabIconPng(size: number): Promise<Buffer> {
  const src = `data:image/svg+xml;base64,${Buffer.from(tabIconSvg()).toString("base64")}`;
  const response = new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer, not a page
    <img src={src} width={size} height={size} alt="" />,
    { width: size, height: size },
  );
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Packs PNG images into one .ico file: a 6-byte header, a 16-byte entry per image, then the
 * images. Each entry gives the size (0 stands for 256), 32 bits per pixel, the byte length and
 * the offset of its image.
 */
export function packIco(images: readonly { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}
