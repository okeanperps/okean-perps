import { ImageResponse } from "next/og";
import { BRAND_COLOURS, MARK_RING, MARK_RING_WIDTH, MARK_VIEWBOX, MARK_WAVE } from "@/lib/brand";

// The home-screen icon at /apple-icon.png, drawn from the same mark as the logo and the favicon
// and written out once at build time. The system rounds the corners, so the background runs to
// the edges.
export const dynamic = "force-static";

const APP_ICON_SIZE = 180;

export function GET() {
  const { background, mark } = BRAND_COLOURS.dark;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background,
      }}
    >
      <svg width={120} height={120} viewBox={MARK_VIEWBOX}>
        <path
          d={MARK_RING}
          fill="none"
          stroke={mark}
          strokeWidth={MARK_RING_WIDTH}
          strokeLinecap="round"
        />
        <path d={MARK_WAVE} fill={mark} />
      </svg>
    </div>,
    { width: APP_ICON_SIZE, height: APP_ICON_SIZE },
  );
}
