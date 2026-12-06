import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import {
  MARK_RING,
  MARK_RING_WIDTH,
  MARK_VIEWBOX,
  MARK_WAVE,
  SHARE_CARD_COLOURS as C,
} from "@/lib/brand";
import { SHARE_IMAGE, SHARE_LINE, SITE_URL } from "@/lib/site";

// The share card at /og-image.png, shown when a page is shared on X, Telegram or Discord: the
// mark, the wordmark and the site's one line, on the light theme. Written out once at build time.
export const dynamic = "force-static";

// DM Sans, the wordmark's face. The renderer reads static .woff files, not the site's variable
// woff2, so the two weights come from the static package.
function font(weight: 400 | 700) {
  return readFile(
    join(
      process.cwd(),
      `node_modules/@fontsource/dm-sans/files/dm-sans-latin-${weight}-normal.woff`,
    ),
  );
}

export async function GET() {
  const [regular, bold] = await Promise.all([font(400), font(700)]);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "88px 96px 72px",
        background: C.background,
        color: C.ink,
        fontFamily: "DM Sans",
        borderBottom: `14px solid ${C.accent}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
        <svg width={136} height={136} viewBox={MARK_VIEWBOX}>
          <path
            d={MARK_RING}
            fill="none"
            stroke={C.accent}
            strokeWidth={MARK_RING_WIDTH}
            strokeLinecap="round"
          />
          <path d={MARK_WAVE} fill={C.accent} />
        </svg>
        <div style={{ display: "flex", alignItems: "baseline", fontSize: 104, lineHeight: 1 }}>
          <span style={{ fontWeight: 700, letterSpacing: -2.6 }}>Okean</span>
          <span style={{ fontWeight: 400, letterSpacing: 2, marginLeft: 26, color: C.inkMuted }}>
            Perps
          </span>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
        <div style={{ display: "flex", fontSize: 54, lineHeight: 1.2, maxWidth: 980 }}>
          {SHARE_LINE}
        </div>
        <div
          style={{
            display: "flex",
            paddingTop: 28,
            borderTop: `2px solid ${C.line}`,
            fontSize: 30,
            color: C.inkMuted,
          }}
        >
          {new URL(SITE_URL).host.replace(/^www\./, "")}
        </div>
      </div>
    </div>,
    {
      width: SHARE_IMAGE.width,
      height: SHARE_IMAGE.height,
      fonts: [
        { name: "DM Sans", data: regular, weight: 400, style: "normal" },
        { name: "DM Sans", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
}
