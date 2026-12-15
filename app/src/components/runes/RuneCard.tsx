import { AppLink as Link } from "@/components/AppLink";
import { formatFixed, formatUsdc } from "@/lib/format";
import { demoLink, type NetworkKey } from "@/lib/network";
import { mintProgressBps, runeBadge, runeLink, RUNE_TOKEN_DECIMALS, type Rune } from "@/lib/runes";
import { Pill } from "../Pill";
import ui from "../ui.module.css";
import styles from "./Runes.module.css";

/** A token amount without trailing zero decimals, e.g. 1000 or 12.5. */
export function tokenAmount(wad: bigint): string {
  return formatFixed(wad, RUNE_TOKEN_DECIMALS, 4).replace(/\.?0+$/, "");
}

/** How far minting has got: a bar, then mints of the cap and the share. */
export function MintProgress({ mints, cap }: { mints: bigint; cap: bigint }) {
  const bps = mintProgressBps(mints, cap);
  const percent = formatFixed(bps, 2, 1);
  return (
    <div className={styles.progress}>
      <div
        className={styles.track}
        role="progressbar"
        aria-label="Mints"
        aria-valuemin={0}
        aria-valuemax={Number(cap)}
        aria-valuenow={Number(mints)}
        aria-valuetext={`${mints.toLocaleString("en-US")} of ${cap.toLocaleString("en-US")} mints`}
      >
        <div className={styles.fill} style={{ width: `${Number(bps) / 100}%` }} />
      </div>
      <p className={styles.progressText}>
        <span>
          {mints.toLocaleString("en-US")} / {cap.toLocaleString("en-US")} mints
        </span>
        <span>{percent}%</span>
      </p>
    </div>
  );
}

/**
 * One rune on the mint board: its name and symbol, how far minting has got, the mint price, what
 * comes next in UTC and its status. `preview` shows the etch form's rune before it exists.
 */
export function RuneCard({
  rune,
  network,
  unit,
  now,
  preview = false,
}: {
  rune: Rune;
  network: NetworkKey;
  /** The margin token's symbol, for the mint price. */
  unit: string;
  now: bigint;
  preview?: boolean;
}) {
  const badge = runeBadge(rune, now);
  const titleId = `rune-${preview ? "preview" : `${network}-${rune.id}`}`;
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHead}>
        <h3 id={titleId} className={styles.name}>
          {preview ? rune.name : <Link href={runeLink(rune.id, network)}>{rune.name}</Link>}
        </h3>
        <Pill tone={badge.tone}>{badge.label}</Pill>
      </header>
      <p className={styles.symbol}>{rune.symbol}</p>
      <MintProgress mints={rune.mints} cap={rune.terms.mintCap} />
      <dl className={ui.stats}>
        <div>
          <dt>Mint price</dt>
          <dd>
            {formatUsdc(rune.terms.mintPrice)} {unit}
          </dd>
        </div>
        <div>
          <dt>Each mint gives</dt>
          <dd>
            {tokenAmount(rune.terms.amountPerMint)} {rune.symbol}
          </dd>
        </div>
      </dl>
      <p className={ui.hint}>
        {rune.status.kind === "open" ? (
          <Link href={demoLink(`/markets/?market=${rune.status.market}`, network)}>
            Trade {rune.symbol} on Markets
          </Link>
        ) : (
          badge.detail
        )}
      </p>
    </article>
  );
}
