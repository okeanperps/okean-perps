"use client";

import { useId, useState } from "react";
import { AppLink as Link } from "@/components/AppLink";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import type { RuneNetworkState } from "@/hooks/useRunes";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { useConnection } from "@/hooks/useWallet";
import { percent as percentOf } from "@/lib/docsTerms";
import { formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import { demoLink, explorerAddressUrl, NETWORKS } from "@/lib/network";
import {
  mintsAllowed,
  runeActions,
  runeBadge,
  type Rune,
  type RuneWrites,
  runeNetworkName,
} from "@/lib/runes";
import { Pill } from "../Pill";
import { PreviewEmpty } from "../PreviewEmpty";
import { TxStatus } from "../TxStatus";
import ui from "../ui.module.css";
import { MintProgress, tokenAmount } from "./RuneCard";
import styles from "./Runes.module.css";

/** One button that runs `steps`, with its own progress line. */
function ActionButton({
  label,
  steps,
  doneText,
  chain,
  quiet = false,
}: {
  label: string;
  /** The steps to run, or null when there are none to send. */
  steps: (() => TxStep[]) | null;
  doneText: string;
  chain: string;
  quiet?: boolean;
}) {
  const tx = useTransaction();
  return (
    <>
      <div className={ui.actions}>
        <button
          type="button"
          className={quiet ? ui.buttonQuiet : ui.button}
          disabled={steps === null || tx.busy}
          onClick={() => steps && void tx.run(steps())}
        >
          {label}
        </button>
      </div>
      {tx.state.status !== "idle" && (
        <TxStatus
          state={tx.state}
          doneText={doneText}
          chain={chain}
          onRetry={() => void tx.retry()}
        />
      )}
    </>
  );
}

function MintBox({
  rune,
  unit,
  chain,
  walletMints,
  writes,
}: {
  rune: Rune;
  unit: string;
  chain: string;
  walletMints: bigint | null;
  writes: RuneWrites | null;
}) {
  const id = useId();
  const [count, setCount] = useState("1");
  const tx = useTransaction();
  const allowed = walletMints === null ? null : mintsAllowed(rune, walletMints);
  const n = /^\d+$/.test(count.trim()) ? BigInt(count.trim()) : null;
  const error =
    n === null || n < 1n
      ? "Enter a whole number of mints, 1 or more."
      : allowed !== null && n > allowed
        ? `This wallet can make ${allowed.toLocaleString("en-US")} more mint${allowed === 1n ? "" : "s"} at most.`
        : null;
  const cost = n !== null && n > 0n ? n * rune.terms.mintPrice : null;
  return (
    <section aria-labelledby={`${id}-title`} className={ui.card}>
      <h3 id={`${id}-title`}>Mint</h3>
      <div className={ui.field}>
        <label htmlFor={`${id}-count`}>Mints</label>
        <input
          id={`${id}-count`}
          className={ui.input}
          inputMode="numeric"
          value={count}
          onChange={(e) => setCount(e.target.value)}
          aria-invalid={error !== null}
          aria-describedby={`${id}-cost`}
        />
      </div>
      <dl id={`${id}-cost`} className={ui.stats}>
        <div>
          <dt>Cost</dt>
          <dd>{cost !== null ? `${formatUsdc(cost)} ${unit}` : "—"}</dd>
        </div>
        <div>
          <dt>You get</dt>
          <dd>
            {n !== null && n > 0n ? tokenAmount(n * rune.terms.amountPerMint) : "—"} {rune.symbol}
          </dd>
        </div>
        <div>
          <dt>Wallet cap</dt>
          <dd>
            {rune.terms.walletCap === 0n
              ? "No limit"
              : `${rune.terms.walletCap.toLocaleString("en-US")} mints`}
            {walletMints !== null && `, ${walletMints.toLocaleString("en-US")} made`}
          </dd>
        </div>
      </dl>
      {error && count.trim() !== "" && <p className={ui.error}>{error}</p>}
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.button}
          disabled={writes === null || error !== null || tx.busy}
          onClick={() => writes && n !== null && void tx.run(writes.mint(rune, n))}
        >
          Mint {rune.symbol}
        </button>
      </div>
      {writes === null && (
        <p className={ui.hint}>Minting opens once the rune launcher is deployed on {chain}.</p>
      )}
      {tx.state.status !== "idle" && (
        <TxStatus
          state={tx.state}
          doneText={`Minted. The ${rune.symbol} is in your wallet.`}
          chain={chain}
          onRetry={() => void tx.retry()}
        />
      )}
    </section>
  );
}

/**
 * A rune's own page: its details and terms, a mint box while it mints, a refund box when it
 * failed, the buttons anyone can press when a step is due, and the etcher's creator fees.
 */
export function RuneDetail({ state, id }: { state: RuneNetworkState; id: bigint }) {
  const now = useNow(1_000);
  const unit = useMarginSymbol(state.network);
  const settings = NETWORKS[state.network];
  const chain = runeNetworkName(state.network);
  const account = useConnection().address ?? null;
  const back = (
    <p>
      <Link href="/runes/">Back to the mint board</Link>
    </p>
  );

  if (state.launcher === null || state.runes === null) {
    return (
      <section aria-labelledby="rune-title" className={ui.section}>
        <h2 id="rune-title">Rune {String(id)}</h2>
        {state.launcher === null ? (
          <PreviewEmpty>
            This rune shows here once the rune launcher is deployed on {chain}: its terms, mint
            progress, and the buttons to mint, seal, open its market or take a refund.
          </PreviewEmpty>
        ) : (
          <p className={ui.hint} role="status">
            Reading the rune on {chain}…
          </p>
        )}
        {back}
      </section>
    );
  }
  const rune = state.runes.find((r) => r.id === id);
  if (!rune) {
    return (
      <section aria-labelledby="rune-title" className={ui.section}>
        <h2 id="rune-title">Rune {String(id)}</h2>
        <p className={ui.empty}>
          No rune {String(id)} has been etched on {chain}.
        </p>
        {back}
      </section>
    );
  }

  const badge = runeBadge(rune, now);
  const can = runeActions(rune, now, account);
  const writes = state.writes;
  const walletMints = state.walletMints?.get(rune.id) ?? (state.walletMints ? 0n : null);
  const { terms, status } = rune;
  return (
    <section aria-labelledby="rune-title" className={ui.section}>
      <header className={styles.cardHead}>
        <h2 id="rune-title" className={styles.name}>
          {rune.name}
        </h2>
        <Pill tone={badge.tone}>{badge.label}</Pill>
      </header>
      <p className={ui.hint}>
        {rune.symbol} on {chain}. {badge.detail}.
      </p>
      <MintProgress mints={rune.mints} cap={terms.mintCap} />
      <dl className={ui.stats}>
        <div>
          <dt>Mint price</dt>
          <dd>
            {formatUsdc(terms.mintPrice)} {unit}
          </dd>
        </div>
        <div>
          <dt>Each mint gives</dt>
          <dd>
            {tokenAmount(terms.amountPerMint)} {rune.symbol}
          </dd>
        </div>
        <div>
          <dt>Raise at the cap</dt>
          <dd>
            {formatUsdc(terms.mintCap * terms.mintPrice)} {unit}
          </dd>
        </div>
        <div>
          <dt>Mints per wallet</dt>
          <dd>
            {terms.walletCap === 0n
              ? "No limit"
              : `${terms.walletCap.toLocaleString("en-US")} at most`}
          </dd>
        </div>
        <div>
          <dt>Premine</dt>
          <dd>{percentOf(terms.premineBps)}</dd>
        </div>
        <div>
          <dt>Minting opens</dt>
          <dd>{formatUtc(terms.mintStart)}</dd>
        </div>
        <div>
          <dt>Minting ends</dt>
          <dd>{formatUtc(terms.mintEnd)}</dd>
        </div>
        {status.kind === "sealed" && (
          <div>
            <dt>Perp market from</dt>
            <dd>{formatUtc(status.opensAt)}</dd>
          </div>
        )}
        <div>
          <dt>Etcher</dt>
          <dd>
            <a href={explorerAddressUrl(settings, rune.etcher)} target="_blank" rel="noreferrer">
              {shortAddress(rune.etcher)}
            </a>
          </dd>
        </div>
      </dl>
      {status.kind === "open" && (
        <p>
          <Link href={demoLink(`/markets/?market=${status.market}`, state.network)}>
            Trade {rune.symbol} on Markets
          </Link>
        </p>
      )}

      <div className={styles.boxes}>
        {can.mint && (
          <MintBox
            rune={rune}
            unit={unit}
            chain={chain}
            walletMints={walletMints}
            writes={writes}
          />
        )}
        {can.refund && (
          <section aria-labelledby="refund-title" className={ui.card}>
            <h3 id="refund-title">Refund</h3>
            <p className={ui.hint}>
              Minting ended before the cap was reached, so the rune failed. Each minter can take
              back what their mints paid
              {walletMints !== null &&
                `: this wallet made ${walletMints.toLocaleString("en-US")} mint${walletMints === 1n ? "" : "s"}, ${formatUsdc(walletMints * terms.mintPrice)} ${unit}`}
              .
            </p>
            <ActionButton
              label="Take my refund"
              steps={writes && walletMints !== 0n ? () => writes.refund(rune) : null}
              doneText="Refunded."
              chain={chain}
            />
          </section>
        )}
        {can.seal && (
          <section aria-labelledby="seal-title" className={ui.card}>
            <h3 id="seal-title">Seal</h3>
            <p className={ui.hint}>
              The rune minted out. Anyone can seal it: its pool opens, and the watch period before
              its perp market starts.
            </p>
            <ActionButton
              label="Seal"
              steps={writes ? () => writes.seal(rune) : null}
              doneText="Sealed. The pool is open."
              chain={chain}
            />
          </section>
        )}
        {can.openMarket && (
          <section aria-labelledby="open-title" className={ui.card}>
            <h3 id="open-title">Open the market</h3>
            <p className={ui.hint}>
              The watch period is over. Anyone can open the perp market for {rune.symbol} now.
            </p>
            <ActionButton
              label="Open the market"
              steps={writes ? () => writes.openMarket(rune) : null}
              doneText="The perp market is open."
              chain={chain}
            />
          </section>
        )}
        {can.claimCreatorFees && (
          <section aria-labelledby="fees-title" className={ui.card}>
            <h3 id="fees-title">Creator fees</h3>
            <p className={ui.hint}>
              You etched this rune, so its market&rsquo;s creator fees go to you.
            </p>
            <ActionButton
              label="Claim creator fees"
              steps={writes ? () => writes.claimCreatorFees(rune) : null}
              doneText="Creator fees claimed."
              chain={chain}
              quiet
            />
          </section>
        )}
      </div>
      {back}
    </section>
  );
}
