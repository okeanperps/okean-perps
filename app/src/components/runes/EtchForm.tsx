"use client";

import { useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import type { RuneNetworkState } from "@/hooks/useRunes";
import { usePageWalletNetwork } from "@/hooks/usePageWalletNetwork";
import { useTransaction } from "@/hooks/useTransaction";
import { parseAmountInput } from "@/lib/amount";
import { formatUsdc, formatUtc, USDC_DECIMALS } from "@/lib/format";
import { type NetworkKey } from "@/lib/network";
import {
  checkEtch,
  normalizeRuneName,
  normalizeRuneSymbol,
  RUNE_MAX_LETTERS,
  runeNameChecks,
  runeNameKey,
  runeRaise,
  RUNE_START_MINT_CAP,
  RUNE_WALLET_PURPOSE,
  startingMintCap,
  type EtchFields,
  type Rune,
  runeNetworkName,
} from "@/lib/runes";
import { TxStatus } from "../TxStatus";
import ui from "../ui.module.css";
import { RuneCard } from "./RuneCard";
import styles from "./Runes.module.css";

const START: EtchFields = {
  name: "",
  symbol: "",
  amountPerMint: "1000",
  mintCap: String(RUNE_START_MINT_CAP),
  mintPrice: "1",
  startsInHours: "1",
  lastsHours: "24",
  preminePercent: "0",
  walletCap: "10",
};

/** The starting mint price, in margin-token units. */
const START_PRICE = BigInt(START.mintPrice) * 10n ** BigInt(USDC_DECIMALS);

/** Whether a rune on `state`'s network already has `name`'s letters; null until read. */
export function nameTaken(state: RuneNetworkState, name: string): boolean | null {
  if (state.runes === null) return null;
  const key = runeNameKey(name);
  return state.runes.some((rune) => runeNameKey(rune.name) === key);
}

function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (describedBy: string | undefined) => ReactNode;
  id: string;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={ui.field}>
      <label htmlFor={id}>{label}</label>
      {children(describedBy)}
      {hint && (
        <p id={hintId} className={ui.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={ui.error}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Etch a rune: its name, with the rules checked as it is typed, its symbol and mint terms, the
 * raise it needs, and a preview of its card on the mint board.
 */
export function EtchForm({ networks }: { networks: RuneNetworkState[] }) {
  const id = useId();
  const [typed, setFields] = useState<EtchFields>(START);
  const [capTyped, setCapTyped] = useState(false);
  const [touched, setTouched] = useState(false);
  const [networkKey, setNetworkKey] = useState<NetworkKey>(networks[0]!.network);
  const state = networks.find((n) => n.network === networkKey) ?? networks[0]!;
  usePageWalletNetwork(state.network, runeNetworkName(state.network), RUNE_WALLET_PURPOSE);
  // Until the mint cap is typed, it follows the chosen network's minimum raise.
  const fields: EtchFields = capTyped
    ? typed
    : { ...typed, mintCap: String(startingMintCap(state.minRaise, START_PRICE)) };
  const unit = useMarginSymbol(state.network);
  const chain = runeNetworkName(state.network);
  const now = useNow(30_000);
  const tx = useTransaction();

  const name = normalizeRuneName(fields.name);
  const checks = runeNameChecks(name, nameTaken(state, name));
  const check = checkEtch(fields, now, state.minRaise, unit);
  const errors = check.ok ? {} : check.errors;
  const shown = (key: keyof EtchFields) =>
    touched || (key === "mintCap" ? capTyped : fields[key] !== START[key])
      ? errors[key]
      : undefined;
  const set = (key: keyof EtchFields) => (event: ChangeEvent<HTMLInputElement>) => {
    if (key === "mintCap") setCapTyped(true);
    setFields((f) => ({ ...f, [key]: event.target.value }));
  };

  const taken = checks.find((c) => c.rule === "taken")!.ok === false;
  const canSend = check.ok && !taken && state.writes !== null && !tx.busy;
  const cap = /^\d+$/.test(fields.mintCap.trim()) ? BigInt(fields.mintCap.trim()) : null;
  const price = parseAmountInput(fields.mintPrice, USDC_DECIMALS, unit);
  const raise =
    cap !== null && cap > 0n && price.ok
      ? runeRaise({ mintCap: cap, mintPrice: price.value })
      : null;
  const previewRune: Rune | null = check.ok
    ? {
        id: 0n,
        name: check.input.name,
        symbol: check.input.symbol,
        etcher: "0x0000000000000000000000000000000000000000",
        terms: check.input.terms,
        mints: 0n,
        status: { kind: "minting" },
      }
    : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!check.ok || taken || state.writes === null) return;
    void tx.run(state.writes.etch(check.input));
  };

  return (
    <section aria-labelledby="etch-title" className={ui.section}>
      <h2 id="etch-title">Etch a rune</h2>
      <div className={styles.etch}>
        <form className={ui.card} onSubmit={submit} noValidate>
          {networks.length > 1 && (
            <fieldset className={styles.networkChoice}>
              <legend>Network</legend>
              {networks.map((n) => (
                <label key={n.network}>
                  <input
                    type="radio"
                    name={`${id}-network`}
                    checked={n.network === networkKey}
                    onChange={() => setNetworkKey(n.network)}
                  />
                  {runeNetworkName(n.network)}
                </label>
              ))}
            </fieldset>
          )}

          <Field id={`${id}-name`} label="Name" error={shown("name")}>
            {(describedBy) => (
              <input
                id={`${id}-name`}
                className={ui.input}
                value={name}
                onChange={set("name")}
                placeholder="UNCOMMON•GOODS"
                autoComplete="off"
                spellCheck={false}
                maxLength={RUNE_MAX_LETTERS * 2}
                aria-describedby={[describedBy, `${id}-checks`].filter(Boolean).join(" ")}
              />
            )}
          </Field>
          <ul id={`${id}-checks`} className={styles.checks} aria-label="Name rules">
            {checks.map((c) => (
              <li key={c.rule} data-ok={String(c.ok)}>
                <span className={styles.mark} aria-hidden="true">
                  {c.ok === true ? "✓" : c.ok === false ? "✗" : "·"}
                </span>
                <span>
                  {c.rule === "taken" && c.ok === null && state.launcher === null
                    ? `${c.text}: checked once the rune launcher is deployed on ${chain}`
                    : c.text}
                  <span className={ui.visuallyHidden}>
                    {c.ok === true
                      ? " (met)"
                      : c.ok === false
                        ? " (not met)"
                        : " (not checked yet)"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p className={ui.hint}>Type a point (.) for a spacer between words.</p>

          <div className={styles.terms}>
            <Field id={`${id}-symbol`} label="Symbol" error={shown("symbol")}>
              {(describedBy) => (
                <input
                  id={`${id}-symbol`}
                  className={ui.input}
                  value={normalizeRuneSymbol(fields.symbol)}
                  onChange={set("symbol")}
                  placeholder="GOODS"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field id={`${id}-amount`} label="Tokens per mint" error={shown("amountPerMint")}>
              {(describedBy) => (
                <input
                  id={`${id}-amount`}
                  className={ui.input}
                  inputMode="decimal"
                  value={fields.amountPerMint}
                  onChange={set("amountPerMint")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field id={`${id}-cap`} label="Mint cap (mints)" error={shown("mintCap")}>
              {(describedBy) => (
                <input
                  id={`${id}-cap`}
                  className={ui.input}
                  inputMode="numeric"
                  value={fields.mintCap}
                  onChange={set("mintCap")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field id={`${id}-price`} label={`Mint price (${unit})`} error={shown("mintPrice")}>
              {(describedBy) => (
                <input
                  id={`${id}-price`}
                  className={ui.input}
                  inputMode="decimal"
                  value={fields.mintPrice}
                  onChange={set("mintPrice")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field
              id={`${id}-wallet`}
              label="Mints per wallet, at most"
              hint="0 for no limit."
              error={shown("walletCap")}
            >
              {(describedBy) => (
                <input
                  id={`${id}-wallet`}
                  className={ui.input}
                  inputMode="numeric"
                  value={fields.walletCap}
                  onChange={set("walletCap")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field
              id={`${id}-premine`}
              label="Premine (% of supply you keep)"
              hint="At most 10%, minted to you when the rune is sealed."
              error={shown("preminePercent")}
            >
              {(describedBy) => (
                <input
                  id={`${id}-premine`}
                  className={ui.input}
                  inputMode="decimal"
                  value={fields.preminePercent}
                  onChange={set("preminePercent")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field
              id={`${id}-starts`}
              label="Minting opens in (hours)"
              error={shown("startsInHours")}
              hint={check.ok ? `Opens ${formatUtc(check.input.terms.mintStart)}` : undefined}
            >
              {(describedBy) => (
                <input
                  id={`${id}-starts`}
                  className={ui.input}
                  inputMode="numeric"
                  value={fields.startsInHours}
                  onChange={set("startsInHours")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field
              id={`${id}-lasts`}
              label="Minting lasts (hours)"
              error={shown("lastsHours")}
              hint={check.ok ? `Ends ${formatUtc(check.input.terms.mintEnd)}` : undefined}
            >
              {(describedBy) => (
                <input
                  id={`${id}-lasts`}
                  className={ui.input}
                  inputMode="numeric"
                  value={fields.lastsHours}
                  onChange={set("lastsHours")}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          </div>

          <div className={ui.panel} aria-labelledby={`${id}-raise`}>
            <p id={`${id}-raise`} className={ui.status}>
              Raise needed:{" "}
              <strong className="num">
                {raise !== null ? `${formatUsdc(raise)} ${unit}` : "enter the mint cap and price"}
              </strong>
              {raise !== null && cap !== null && price.ok && (
                <>
                  {" "}
                  ({cap.toLocaleString("en-US")} mints × {formatUsdc(price.value)} {unit})
                </>
              )}
            </p>
            <p className={ui.hint}>
              The raise is what every mint pays together, and it seeds the rune&rsquo;s pool once it
              is sealed. A perp market can only open on a pool deep enough that moving its price 2%
              costs at least what the Guarded tier asks, so the launcher takes no raise below its
              minimum
              {state.minRaise !== null
                ? `: ${formatUsdc(state.minRaise)} ${unit}.`
                : `, which shows here once the rune launcher is deployed on ${chain}.`}{" "}
              If minting ends before the cap is reached, the rune fails and every minter can take
              their payment back.
            </p>
            {errors.raise && (
              <p className={ui.error} role="alert">
                {errors.raise}
              </p>
            )}
          </div>

          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={!canSend}>
              Etch {check.ok ? check.input.name : "rune"}
            </button>
          </div>
          {state.writes === null && (
            <p className={ui.hint}>Etching opens once the rune launcher is deployed on {chain}.</p>
          )}
          {tx.state.status !== "idle" && (
            <TxStatus
              state={tx.state}
              doneText="Rune etched. It shows on the mint board."
              chain={chain}
              onRetry={() => void tx.retry()}
            />
          )}
        </form>

        <div className={styles.preview}>
          <h3>Preview on the mint board</h3>
          {previewRune ? (
            <RuneCard rune={previewRune} network={state.network} unit={unit} now={now} preview />
          ) : (
            <p className={ui.empty}>The card shows here once the name and terms are complete.</p>
          )}
        </div>
      </div>
    </section>
  );
}
