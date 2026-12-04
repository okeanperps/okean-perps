import styles from "./landing.module.css";

// A pool price that is pushed up hard for a moment, and the market's mark beside it: a
// 30-minute average that each update may move only a capped step. Shapes, not data.
const POOL = "M40 170 H200 L214 52 L232 46 L250 58 L262 168 H620";
const STEPS: Array<[number, number]> = [
  [200, 170],
  [230, 162],
  [260, 154],
  [290, 148],
  [320, 146],
  [350, 150],
  [380, 156],
  [410, 162],
  [440, 168],
  [470, 170],
];
const MARK =
  `M40 170 H${STEPS[0]![0]}` +
  STEPS.slice(1)
    .map(([x, y]) => ` V${y} H${x}`)
    .join("") +
  " H620";

export function PriceCapDiagram() {
  return (
    <figure className={styles.diagram}>
      <svg
        viewBox="0 0 660 200"
        role="img"
        aria-labelledby="cap-title cap-desc"
        className={styles.capSvg}
      >
        <title id="cap-title">A pushed pool price against the market mark</title>
        <desc id="cap-desc">
          The pool price jumps far up for a moment and drops back. The market mark rises only a few
          small capped steps and settles back.
        </desc>
        <g className={styles.capGrid}>
          {[60, 100, 140, 180].map((y) => (
            <line key={y} x1="40" x2="620" y1={y} y2={y} />
          ))}
        </g>
        <path d={POOL} pathLength={1} className={styles.capPool} />
        <path d={MARK} pathLength={1} className={styles.capMark} />
        <g className={styles.capNote}>
          <line x1="292" y1="140" x2="330" y2="104" />
          <text x="336" y="100">
            capped step
          </text>
        </g>
      </svg>
      <ul className={styles.capLegend} aria-hidden="true">
        <li>
          <span className={styles.capPoolKey} />
          Pool price
        </li>
        <li>
          <span className={styles.capMarkKey} />
          Market mark
        </li>
      </ul>
      <figcaption className={styles.caption}>
        Anyone can push a pool&rsquo;s price for a moment. The mark is the pool&rsquo;s 30-minute
        average, and each update can move it only a small capped step, so a spike barely registers.
      </figcaption>
    </figure>
  );
}
