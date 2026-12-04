"use client";

import { useId, useState } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { useNow } from "@/hooks/useNow";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { useOpenAccounts } from "@/hooks/useWindDown";
import { formatCountdown, formatUtc, shortAddress } from "@/lib/format";
import type { MarketInfo } from "@/lib/markets";
import { closeExpired, startWindDown } from "@/lib/tx";
import { closeExpiredOpen } from "@/lib/windDown";
import { Pill } from "./Pill";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";

export function WindDownPill() {
  return <Pill tone="warn">Winding down</Pill>;
}

/**
 * Everything about a market's wind-down on its trade and vault pages: the close-only banner
 * with its countdown, the creator's one-way start, and the public close of expired positions.
 * Renders nothing for a market that is not winding down and an account that did not create it.
 */
export function WindDownPanel({
  market,
  opensAt,
  account,
}: {
  market: MarketInfo;
  /** closeExpiredOpensAt, or null while the market is not winding down. */
  opensAt: bigint | null;
  account: Address | undefined;
}) {
  const now = useNow(1_000);
  const creator = account !== undefined && account.toLowerCase() === market.creator.toLowerCase();
  if (opensAt === null) return creator ? <StartWindDown market={market.address} /> : null;
  const expired = closeExpiredOpen(opensAt, now);
  return (
    <section className={ui.windDown} aria-labelledby="wind-down-title">
      <h2 id="wind-down-title">This market is winding down</h2>
      <p>
        It is close-only: opening a position, adding to one and depositing liquidity are closed.
        Closing, reducing, margin and liquidity withdrawals and liquidations keep working.
      </p>
      {expired ? (
        <p>
          Since{" "}
          <time dateTime={new Date(Number(opensAt) * 1000).toISOString()}>
            {formatUtc(opensAt)}
          </time>
          , anyone can close any position left, at the price its holder&rsquo;s own close would get,
          with no fees.
        </p>
      ) : (
        <p>
          From{" "}
          <time dateTime={new Date(Number(opensAt) * 1000).toISOString()}>
            {formatUtc(opensAt)}
          </time>
          , anyone can close any position left, at the price its holder&rsquo;s own close would get,
          with no fees. Time left:{" "}
          <span className={`num ${ui.countdown}`}>{formatCountdown(opensAt - now)}</span>
        </p>
      )}
      {expired && <CloseExpired market={market.address} />}
    </section>
  );
}

/** The creator's start of the wind-down, behind a confirmation because it cannot be undone. */
function StartWindDown({ market }: { market: Address }) {
  const [confirming, setConfirming] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const tx = useTransaction();
  const checkId = useId();
  const titleId = useId();
  const steps: TxStep[] = [{ label: "Start wind-down", send: () => startWindDown(market) }];

  return (
    <section className={ui.windDownCreator} aria-labelledby={titleId}>
      <h2 id={titleId}>Wind down this market</h2>
      <p className={ui.hint}>
        You created this market. You can wind it down to close-only so its positions run off and
        your stake can leave once none are open.
      </p>
      {!confirming ? (
        <div className={ui.actions}>
          <button type="button" className={ui.buttonQuiet} onClick={() => setConfirming(true)}>
            Start wind-down
          </button>
        </div>
      ) : (
        <div className={ui.panel} role="group" aria-label="Confirm the wind-down">
          <p className={ui.warn}>This cannot be undone. There is no way to reopen the market.</p>
          <ul className={ui.points}>
            <li>
              The market turns close-only at once: nobody can open a position, add to one or deposit
              liquidity.
            </li>
            <li>
              Closing, reducing, margin and liquidity withdrawals and liquidations keep working.
            </li>
            <li>
              Seven days after it starts, anyone can close any position left, at the price its
              holder&rsquo;s own close would get, with no fees.
            </li>
            <li>Your stake stays locked while positions are open, as it does now.</li>
          </ul>
          <label className={ui.check} htmlFor={checkId}>
            <input
              id={checkId}
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            I understand the wind-down is permanent.
          </label>
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              disabled={!agreed || tx.busy}
              onClick={() => void tx.run(steps)}
            >
              Start wind-down permanently
            </button>
            <button
              type="button"
              className={ui.buttonQuiet}
              disabled={tx.busy}
              onClick={() => {
                setConfirming(false);
                setAgreed(false);
                tx.reset();
              }}
            >
              Cancel
            </button>
          </div>
          <TxStatus state={tx.state} steps={1} doneText="The wind-down has started." />
        </div>
      )}
    </section>
  );
}

/** Anyone's close of the positions left, once the wind-down's seven days have passed. */
function CloseExpired({ market }: { market: Address }) {
  const open = useOpenAccounts(market, true);
  const tx = useTransaction();
  const one = useTransaction();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const inputId = useId();
  const accounts = open.data?.accounts ?? [];
  const steps = (list: readonly Address[]): TxStep[] =>
    list.map((account) => ({
      label: `Close ${shortAddress(account)}`,
      send: () => closeExpired(market, account),
    }));
  const valid = isAddress(text.trim(), { strict: false });

  return (
    <div className={ui.panel}>
      <h3>Close expired positions</h3>
      <p className={ui.hint}>
        Each position closes as its holder&rsquo;s own close would, with no trading fee, skew fee or
        bounty. It takes one transaction per position; you pay only gas.
      </p>
      {open.unavailable ? (
        <p className={ui.hint}>
          The list of open positions comes from the indexer, which is not available. Enter an
          account below to close its position.
        </p>
      ) : open.isPending ? (
        <p className={ui.hint} role="status">
          Finding the positions left&hellip;
        </p>
      ) : accounts.length === 0 ? (
        <p className={ui.status}>No positions are left open in this market.</p>
      ) : (
        <>
          <p className={ui.status}>
            {accounts.length === 1 ? "1 position is" : `${accounts.length} positions are`} still
            open.
            {!open.data?.complete &&
              " This market has more trades than were read, so there may be others; enter them below."}
          </p>
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              disabled={tx.busy}
              onClick={() => void tx.run(steps(accounts))}
            >
              Close expired positions ({accounts.length})
            </button>
          </div>
          <TxStatus
            state={tx.state}
            steps={accounts.length}
            doneText="The expired positions are closed."
          />
        </>
      )}
      <form
        className={ui.inlineForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          if (!valid) return;
          void one.run(steps([getAddress(text.trim())])).then((done) => {
            if (done) {
              setText("");
              setTouched(false);
            }
          });
        }}
      >
        <label htmlFor={inputId}>Account to close</label>
        <div className={ui.inputRow}>
          <input
            id={inputId}
            className={ui.input}
            autoComplete="off"
            spellCheck={false}
            placeholder="0x…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={touched && !valid}
          />
          <button type="submit" className={ui.buttonQuiet} disabled={one.busy}>
            Close its position
          </button>
        </div>
        {touched && !valid && (
          <p role="alert" className={ui.error}>
            Enter an account address.
          </p>
        )}
        <TxStatus state={one.state} steps={1} doneText="That position is closed." />
      </form>
    </div>
  );
}
