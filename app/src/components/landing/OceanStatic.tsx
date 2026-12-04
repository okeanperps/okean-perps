import { crestLine, depthAlpha, dotSize, gridFor, oceanPoints, type View } from "@/lib/ocean";

const VIEW: View = { width: 1200, height: 720 };
const BANDS = 6;

/**
 * The ocean frozen at one moment, as SVG: what readers who ask for reduced motion see, and what
 * shows before the canvas starts. Points are grouped into a few depth bands, one path each.
 */
export function OceanStatic({ className }: { className?: string }) {
  const rows = oceanPoints(VIEW, 0, gridFor(VIEW, 0.62));
  const bands = Array.from({ length: BANDS }, () => ({ d: [] as string[], near: 0, n: 0 }));
  for (const row of rows) {
    for (const p of row) {
      const band = Math.min(BANDS - 1, Math.floor(Math.max(0, p.near) * BANDS));
      bands[band]!.d.push(`M${Math.round(p.sx)} ${Math.round(p.sy)}h0`);
      bands[band]!.near += p.near;
      bands[band]!.n += 1;
    }
  }
  const crest = crestLine(VIEW, 0, 48)
    .map((p, i) => `${i ? "L" : "M"}${Math.round(p.sx)} ${Math.round(p.sy)}`)
    .join("");
  return (
    <svg
      className={className}
      viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {bands.map((band, i) => {
        if (band.n === 0) return null;
        const near = band.near / band.n;
        return (
          <path
            key={i}
            d={band.d.join("")}
            stroke="var(--chart)"
            strokeOpacity={depthAlpha(near)}
            strokeWidth={dotSize(near) * 1.6}
            strokeLinecap="round"
            fill="none"
          />
        );
      })}
      <path d={crest} stroke="var(--accent-2)" strokeOpacity={0.25} strokeWidth={8} fill="none" />
      <path d={crest} stroke="var(--accent-2)" strokeWidth={1.6} fill="none" />
    </svg>
  );
}
