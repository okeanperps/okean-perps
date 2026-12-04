/**
 * The hero's ocean: a sine-based height field over a grid of points, seen through a simple
 * perspective camera. Shared by the animated canvas and the static drawing used for reduced
 * motion, so both show the same sea.
 */

export const Z_NEAR = 1;
export const Z_FAR = 7;
const CAMERA_HEIGHT = 1.15;

/** Height of the surface at world (x, z) and time t (seconds). */
export function waveHeight(x: number, z: number, t: number): number {
  return (
    0.16 * Math.sin(x * 0.8 + t * 0.55) +
    0.12 * Math.sin(z * 1.25 - t * 0.75) +
    0.07 * Math.sin((x + z) * 1.7 + t * 0.9) +
    0.04 * Math.sin(x * 2.9 - z * 0.6 - t * 1.3)
  );
}

export interface View {
  width: number;
  height: number;
}

/** Screen position of a world point, and how near it is (1 at the front row, 0 at the horizon). */
export function project(x: number, y: number, z: number, view: View) {
  const focal = view.height * 0.62;
  const horizon = view.height * 0.36;
  return {
    sx: view.width / 2 + (x * focal) / z,
    sy: horizon + ((CAMERA_HEIGHT - y) * focal) / z,
    near: 1 - (z - Z_NEAR) / (Z_FAR - Z_NEAR),
  };
}

export interface Grid {
  cols: number;
  rows: number;
  /** Half-width of the grid in world units: wide enough to reach the screen edge at the horizon. */
  halfWidth: number;
}

/** A grid dense enough to read as a surface, scaled to the view. */
export function gridFor(view: View, density = 1): Grid {
  const focal = view.height * 0.62;
  const halfWidth = ((view.width / 2) * Z_FAR * 0.8) / focal;
  const cols = Math.round(Math.min(220, Math.max(90, view.width / 7)) * density);
  const rows = Math.round(Math.min(54, Math.max(30, view.height / 14)) * density);
  return { cols, rows, halfWidth };
}

export interface OceanPoint {
  sx: number;
  sy: number;
  near: number;
}

/** Every visible point of the surface at time t, far rows first. */
export function oceanPoints(view: View, t: number, grid = gridFor(view)): OceanPoint[][] {
  const rows: OceanPoint[][] = [];
  for (let r = grid.rows - 1; r >= 0; r--) {
    const z = Z_NEAR + ((Z_FAR - Z_NEAR) * r) / (grid.rows - 1);
    const row: OceanPoint[] = [];
    for (let c = 0; c < grid.cols; c++) {
      const x = -grid.halfWidth + (2 * grid.halfWidth * c) / (grid.cols - 1);
      const p = project(x, waveHeight(x, z, t), z, view);
      if (p.sx >= -4 && p.sx <= view.width + 4 && p.sy >= -4 && p.sy <= view.height + 4) {
        row.push(p);
      }
    }
    rows.push(row);
  }
  return rows;
}

/** The price line: the crest of one mid-distance row, sampled across the screen. */
export function crestLine(view: View, t: number, samples = 96): { sx: number; sy: number }[] {
  const z = Z_NEAR + (Z_FAR - Z_NEAR) * 0.28;
  const focal = view.height * 0.62;
  const half = ((view.width / 2) * z) / focal;
  const line: { sx: number; sy: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = -half + (2 * half * i) / samples;
    const { sx, sy } = project(x, waveHeight(x, z, t) + 0.05, z, view);
    line.push({ sx, sy });
  }
  return line;
}

/** Opacity for a point by how near it is: far points fade into the horizon. */
export function depthAlpha(near: number): number {
  return 0.06 + 0.84 * Math.pow(Math.max(0, near), 1.25);
}

/** Dot size in CSS pixels by how near it is. */
export function dotSize(near: number): number {
  return 0.9 + 2.1 * Math.max(0, near);
}

/** Reach of the pointer's swell, in CSS pixels. */
export const CURSOR_RADIUS = 160;

/** Shared answer for every point out of reach, so a frame allocates nothing for them. */
const UNTOUCHED: Readonly<{ lift: number; glow: number }> = Object.freeze({ lift: 0, glow: 0 });

/**
 * How the surface answers a pointer `dx`, `dy` pixels away: a lift in pixels with a slow ripple
 * running outward, and a glow from 0 to 1 that brightens nearby dots. `strength` eases the
 * effect in and out as the pointer enters and leaves.
 */
export function cursorEffect(
  dx: number,
  dy: number,
  strength: number,
  t: number,
): Readonly<{ lift: number; glow: number }> {
  if (strength <= 0 || Math.abs(dx) >= CURSOR_RADIUS || Math.abs(dy) >= CURSOR_RADIUS) {
    return UNTOUCHED;
  }
  const d = Math.hypot(dx, dy);
  if (d >= CURSOR_RADIUS) return UNTOUCHED;
  const k = 1 - d / CURSOR_RADIUS;
  const falloff = k * k * (3 - 2 * k);
  const ripple = Math.cos(d * 0.07 - t * 3.4);
  return { lift: strength * falloff * (12 + 5 * ripple), glow: strength * falloff };
}
