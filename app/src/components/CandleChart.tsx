"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Candle } from "@/lib/indexer";
import { formatPrice, formatUsdc, formatUtc } from "@/lib/format";
import { useRootScale } from "@/hooks/useRootScale";
import styles from "./LineChart.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const HEIGHT = 260;
const PAD = { top: 14, right: 16, bottom: 28, left: 84 };
const WAD = 1e18;

/**
 * Price candles: a rising bucket is an outlined body, a falling one a filled body, so direction
 * never rests on colour alone. A crosshair snaps to the nearest bucket on hover or arrow keys,
 * and the same figures are in a table.
 */
export function CandleChart({ title, candles }: { title: string; candles: readonly Candle[] }) {
  const m = useMarginSymbol();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(720);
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

  const rows = candles.map((c) => ({
    candle: c,
    o: Number(BigInt(c.open)) / WAD,
    h: Number(BigInt(c.high)) / WAD,
    l: Number(BigInt(c.low)) / WAD,
    c: Number(BigInt(c.close)) / WAD,
  }));
  let lo = Math.min(...rows.map((r) => r.l));
  let hi = Math.max(...rows.map((r) => r.h));
  if (hi === lo) {
    const pad = Math.abs(hi) * 0.02 || 1;
    lo -= pad;
    hi += pad;
  }
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const step = plotW / Math.max(rows.length, 1);
  // A 2px surface gap between neighbouring bodies.
  const body = Math.max(1, Math.min(14, step - 2));
  const x = (i: number) => PAD.left + step * i + step / 2;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * plotH;
  const ticks = [hi, (hi + lo) / 2, lo];
  const toWad = (v: number) => BigInt(Math.round(v * WAD));

  function onKey(event: React.KeyboardEvent) {
    const last = rows.length - 1;
    const from = active ?? last;
    const keys: Record<string, number> = {
      ArrowLeft: Math.max(0, from - 1),
      ArrowRight: Math.min(last, from + 1),
      Home: 0,
      End: last,
    };
    const next = keys[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  }

  const shown = active !== null ? rows[active] : undefined;
  const first = rows[0]?.candle.time ?? 0;
  const lastTime = rows.at(-1)?.candle.time ?? 0;

  return (
    <figure className={styles.figure}>
      <figcaption id={titleId} className={styles.title}>
        {title}
      </figcaption>
      <ul className={styles.legend} aria-label="Legend">
        <li>
          <span className={`${styles.swatch} ${styles.swatchUp}`} aria-hidden="true" />
          Rising, outlined
        </li>
        <li>
          <span className={`${styles.swatch} ${styles.swatchDown}`} aria-hidden="true" />
          Falling, filled
        </li>
      </ul>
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
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * width;
            const i = Math.floor((px - PAD.left) / step);
            setActive(Math.min(rows.length - 1, Math.max(0, i)));
          }}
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
                {formatPrice(toWad(v))}
              </text>
            </g>
          ))}
          <text className={styles.axis} x={PAD.left} y={HEIGHT - 8}>
            {formatUtc(first)}
          </text>
          <text className={styles.axis} x={PAD.left + plotW} y={HEIGHT - 8} textAnchor="end">
            {formatUtc(lastTime)}
          </text>
          {shown && active !== null && (
            <line
              className={styles.crosshair}
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={PAD.top + plotH}
            />
          )}
          {rows.map((r, i) => {
            const up = r.c >= r.o;
            const top = y(Math.max(r.o, r.c));
            const bottom = y(Math.min(r.o, r.c));
            return (
              <g key={r.candle.time} className={up ? styles.up : styles.down}>
                <line x1={x(i)} x2={x(i)} y1={y(r.h)} y2={y(r.l)} className={styles.wick} />
                <rect
                  x={x(i) - body / 2}
                  y={top}
                  width={body}
                  height={Math.max(1, bottom - top)}
                  rx={Math.min(2, body / 4)}
                  className={styles.body}
                />
              </g>
            );
          })}
        </svg>
        {shown && (
          <p className={styles.tooltip} style={{ left: `${(x(active!) / width) * 100}%` }}>
            <span>{formatUtc(shown.candle.time)}</span>
            <span className="num">
              O {formatPrice(BigInt(shown.candle.open))} H {formatPrice(BigInt(shown.candle.high))}
            </span>
            <span className="num">
              L {formatPrice(BigInt(shown.candle.low))} C {formatPrice(BigInt(shown.candle.close))}
            </span>
            <span className="num">
              Volume {formatUsdc(BigInt(shown.candle.volume))} {m}
            </span>
          </p>
        )}
      </div>
      <p id={`${titleId}-summary`} className={styles.summary}>
        {rows.length} buckets from {formatUtc(first)} to {formatUtc(lastTime)}; latest close{" "}
        {rows.length ? formatPrice(BigInt(rows.at(-1)!.candle.close)) : "none"}. Use the arrow keys
        to read each bucket.
      </p>
      <details className={styles.table}>
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">Open</th>
              <th scope="col">High</th>
              <th scope="col">Low</th>
              <th scope="col">Close</th>
              <th scope="col">Volume ({m})</th>
            </tr>
          </thead>
          <tbody>
            {candles.map((c) => (
              <tr key={c.time}>
                <td className="num">{formatUtc(c.time)}</td>
                <td className="num">{formatPrice(BigInt(c.open))}</td>
                <td className="num">{formatPrice(BigInt(c.high))}</td>
                <td className="num">{formatPrice(BigInt(c.low))}</td>
                <td className="num">{formatPrice(BigInt(c.close))}</td>
                <td className="num">{formatUsdc(BigInt(c.volume))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
