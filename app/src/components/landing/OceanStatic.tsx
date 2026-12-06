import { crestLine, depthAlpha, dotSize, gridFor, oceanPoints, type View } from "@/lib/ocean";

/** Below this width the phone-shaped drawing shows, and the canvas draws in its space. */
export const NARROW_MAX_WIDTH = 767;

/**
 * The two drawings. The wide one is light on bytes: dots in a few depth bands, round, at a lower
 * density than the canvas. The phone-shaped one is the canvas's own first frame on a phone: the
 * same view, density, rows, square dots and crest, so when the canvas fades in over it on a phone
 * the screen does not change.
 */
export const OCEAN_DRAWINGS = {
  wide: {
    view: { width: 1200, height: 720 },
    density: 0.62,
    exact: false,
    crest: { segments: 48, glowAlpha: 0.25, glowWidth: 8 },
  },
  narrow: {
    view: { width: 420, height: 720 },
    density: 0.75,
    exact: true,
    crest: { segments: undefined, glowAlpha: 0.22, glowWidth: 7 },
  },
} as const satisfies Record<
  string,
  {
    view: View;
    density: number;
    exact: boolean;
    crest: { segments: number | undefined; glowAlpha: number; glowWidth: number };
  }
>;

const BANDS = 6;

interface Stroke {
  d: string[];
  near: number;
  n: number;
  x: number;
  y: number;
}

/**
 * The ocean frozen at one moment, as SVG: what readers who ask for reduced motion see, and what
 * shows before the canvas starts. Each dot is a zero-length stroke, placed relative to its path's
 * previous dot: the same drawing in far fewer bytes of page.
 */
export function OceanStatic({
  className,
  shape = "wide",
}: {
  className?: string;
  shape?: keyof typeof OCEAN_DRAWINGS;
}) {
  const { view, density, exact, crest } = OCEAN_DRAWINGS[shape];
  const rows = oceanPoints(view, 0, gridFor(view, density));
  // Exact: one path per row, as the canvas draws a row in one size and opacity. Otherwise a few
  // depth bands.
  const strokes: Stroke[] = Array.from({ length: exact ? rows.length : BANDS }, () => ({
    d: [],
    near: 0,
    n: 0,
    x: 0,
    y: 0,
  }));
  rows.forEach((row, r) => {
    for (const p of row) {
      const stroke = exact
        ? strokes[r]!
        : strokes[Math.min(BANDS - 1, Math.floor(Math.max(0, p.near) * BANDS))]!;
      const x = Math.round(p.sx);
      const y = Math.round(p.sy);
      stroke.d.push(stroke.n === 0 ? `M${x} ${y}h0` : `m${x - stroke.x} ${y - stroke.y}h0`);
      stroke.x = x;
      stroke.y = y;
      // The canvas sizes a row by its first dot.
      stroke.near += exact ? (stroke.n === 0 ? p.near : 0) : p.near;
      stroke.n += 1;
    }
  });
  const crestPath = crestLine(view, 0, crest.segments)
    .map((p, i) => `${i ? "L" : "M"}${Math.round(p.sx)} ${Math.round(p.sy)}`)
    .join("");
  return (
    <svg
      className={className}
      viewBox={`0 0 ${view.width} ${view.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {strokes.map((stroke, i) => {
        if (stroke.n === 0) return null;
        const near = exact ? stroke.near : stroke.near / stroke.n;
        return (
          <path
            key={i}
            d={stroke.d.join("")}
            stroke="var(--chart)"
            strokeOpacity={depthAlpha(near)}
            // Square dots the canvas's size; the wide drawing's round dots are a little larger.
            strokeWidth={exact ? dotSize(near) : dotSize(near) * 1.6}
            strokeLinecap={exact ? "square" : "round"}
            fill="none"
          />
        );
      })}
      <path
        d={crestPath}
        stroke="var(--accent-2)"
        strokeOpacity={crest.glowAlpha}
        strokeWidth={crest.glowWidth}
        strokeLinejoin={exact ? "round" : undefined}
        fill="none"
      />
      <path
        d={crestPath}
        stroke="var(--accent-2)"
        strokeWidth={1.6}
        strokeLinejoin={exact ? "round" : undefined}
        fill="none"
      />
    </svg>
  );
}
