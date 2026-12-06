"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatUtc } from "@/lib/format";
import { useRootScale } from "@/hooks/useRootScale";
import styles from "./LineChart.module.css";

export interface ChartPoint {
  /** UTC seconds. */
  time: number;
  value: bigint;
}

const HEIGHT = 200;
const PAD = { top: 14, right: 84, bottom: 28, left: 72 };

/**
 * One series over time: a 2px line with its latest value at the end, a crosshair that snaps to
 * the nearest point on hover or arrow keys, and the same figures as a table.
 */
export function LineChart({
  title,
  points,
  decimals,
  format,
}: {
  title: string;
  points: readonly ChartPoint[];
  /** Decimals of `value`, used only to place points; labels come from `format`. */
  decimals: number;
  format: (value: bigint) => string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(640);
  // Drawn in design units (a 16 px root) and shown at the page's scale, so the chart, its padding
  // and its labels shrink with the rest of the page.
  const rootScale = useRootScale();
  const width = measured / rootScale;
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = 10 ** decimals;
  const ys = points.map((p) => Number(p.value) / scale);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (hi === lo) {
    const pad = Math.abs(hi) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  }
  const t0 = points[0]?.time ?? 0;
  const t1 = points.at(-1)?.time ?? 1;
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + (t1 === t0 ? plotW : ((t - t0) / (t1 - t0)) * plotW);
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * plotH;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.time)},${y(ys[i]!)}`).join("");
  const ticks = [hi, (hi + lo) / 2, lo];
  const toUnits = (v: number) => BigInt(Math.round(v * scale));

  function nearest(clientX: number, rect: DOMRect) {
    const px = ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(x(points[i]!.time) - px) < Math.abs(x(points[best]!.time) - px)) best = i;
    }
    return best;
  }

  function onKey(event: React.KeyboardEvent) {
    const last = points.length - 1;
    const from = active ?? last;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(0, from - 1)
        : event.key === "ArrowRight"
          ? Math.min(last, from + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  }

  const last = points.at(-1);
  const shown = active !== null ? points[active] : undefined;

  return (
    <figure className={styles.figure}>
      <figcaption id={titleId} className={styles.title}>
        {title}
      </figcaption>
      <div ref={wrapRef} className={styles.plot}>
        <svg
          width={measured}
          height={HEIGHT * rootScale}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-labelledby={titleId}
          aria-describedby={`${titleId}-summary`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onPointerMove={(e) =>
            setActive(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))
          }
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((v, i) => (
            <g key={i}>
              <line
                className={styles.grid}
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={y(v)}
                y2={y(v)}
              />
              <text className={styles.axis} x={PAD.left - 8} y={y(v)} textAnchor="end" dy="0.32em">
                {format(toUnits(v))}
              </text>
            </g>
          ))}
          <text className={styles.axis} x={PAD.left} y={HEIGHT - 8}>
            {formatUtc(t0).slice(0, 10)}
          </text>
          <text className={styles.axis} x={PAD.left + plotW} y={HEIGHT - 8} textAnchor="end">
            {formatUtc(t1).slice(0, 10)}
          </text>
          <path className={styles.line} d={path} />
          {last && (
            <text className={styles.endLabel} x={x(last.time) + 8} y={y(ys.at(-1)!)} dy="0.32em">
              {format(last.value)}
            </text>
          )}
          {shown && active !== null && (
            <g>
              <line
                className={styles.crosshair}
                x1={x(shown.time)}
                x2={x(shown.time)}
                y1={PAD.top}
                y2={PAD.top + plotH}
              />
              <circle className={styles.dot} cx={x(shown.time)} cy={y(ys[active]!)} r={4} />
            </g>
          )}
        </svg>
        {shown && (
          <p className={styles.tooltip} style={{ left: `${(x(shown.time) / width) * 100}%` }}>
            <span>{formatUtc(shown.time)}</span>
            <span className="num">{format(shown.value)}</span>
          </p>
        )}
      </div>
      <p id={`${titleId}-summary`} className={styles.summary}>
        {points.length} points from {formatUtc(t0)} to {formatUtc(t1)}; latest{" "}
        {last ? format(last.value) : "none"}. Use the arrow keys to read each point.
      </p>
      <details className={styles.table}>
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">{title}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.time}>
                <td className="num">{formatUtc(p.time)}</td>
                <td className="num">{format(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
