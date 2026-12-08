"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import type { Address } from "viem";
import { AppLink as Link } from "@/components/AppLink";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import { usePendingMessage, useQuantumAccountState, useTradingThrough } from "@/hooks/useQuantum";
import { useTransaction } from "@/hooks/useTransaction";
import { formatUsdc, shortAddress } from "@/lib/format";
import type { QuantumTree } from "@/lib/oqa1/oqa1";
import {
  allowMarketCall,
  canLockAcrossTabs,
  leftToday,
  masterFrom,
  setTradingThrough,
} from "@/lib/quantumAccount";
import styles from "./QuantumAccountView.module.css";
import { BUILDING_KEYS, Progress, SecretField, useQuantumSigning } from "./QuantumSigning";
import tradeStyles from "./TradeView.module.css";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";

/**
 * Picks where the market page's orders come from: the wallet itself, or the wallet's quantum
 * account with the wallet signing as its everyday key. Shown only when the wallet has an account
 * on this network; leaving the page sends orders from the wallet again.
 */
export function TradeFrom({ quantum }: { quantum: Address | null }) {
  const through = useTradingThrough();
  const network = useNetwork();
  const m = useMarginSymbol();
  const state = useQuantumAccountState(quantum);
  const name = useId();

  useEffect(() => {
    if (quantum === null) setTradingThrough(null);
  }, [quantum]);
  useEffect(() => () => setTradingThrough(null), []);

  if (quantum === null) return null;
  const onAccount = through === quantum;
  return (
    <fieldset className={ui.choices}>
      <legend>Trade from</legend>
      <label>
        <input
          type="radio"
          name={name}
          checked={!onAccount}
          onChange={() => setTradingThrough(null)}
        />
        Wallet
      </label>
      <label>
        <input
          type="radio"
          name={name}
          checked={onAccount}
          onChange={() => setTradingThrough(quantum)}
        />
        Quantum account
      </label>
      {onAccount && (
        <div className={styles.through}>
          <p className={ui.hint}>
            Orders use the {m} in your quantum account, {shortAddress(quantum)}, and your wallet
            signs them as its everyday key. Margin withdrawn from this market goes back to the
            account.
            {state.data &&
              ` Left to deposit today: ${formatUsdc(leftToday(state.data))} ${m}.`}{" "}
            <Link href={network.IS_DEMO ? `/quantum/?chain=${network.CHAIN_ID}` : "/quantum/"}>
              Your quantum account
            </Link>
          </p>
        </div>
      )}
    </fieldset>
  );
}

/**
 * The step before the everyday key can trade `market` from quantum account `account`: allowing
 * the market, which takes a signature from the master secret (allowMarket through execute).
 */
export function AllowMarket({ account, market }: { account: Address; market: Address }) {
  const network = useNetwork();
  const queryClient = useQueryClient();
  const state = useQuantumAccountState(account);
  const pending = usePendingMessage(account, state.data ?? undefined);
  const signing = useQuantumSigning(account);
  const tx = useTransaction();
  const [secretText, setSecretText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const accountPage = network.IS_DEMO ? `/quantum/?chain=${network.CHAIN_ID}` : "/quantum/";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    let tree: QuantumTree;
    try {
      tree = await signing.treeFrom(masterFrom(secretText));
    } catch (e) {
      setError(e instanceof Error ? e.message : "This master secret could not be used.");
      return;
    } finally {
      setSecretText("");
    }
    tx.reset();
    await tx.run([signing.step("Allow this market", tree, allowMarketCall(account, market))]);
    await queryClient.invalidateQueries({ queryKey: ["chain"] });
  }

  return (
    <section aria-labelledby="allow-title" className={tradeStyles.panel}>
      <h2 id="allow-title">Allow this market</h2>
      {pending.data ? (
        <p className={ui.warn}>
          A signed message is waiting for your quantum account&rsquo;s next key. Finish it on{" "}
          <Link href={accountPage}>your quantum account</Link> first.
        </p>
      ) : !canLockAcrossTabs() ? (
        <p className={ui.warn}>
          This browser cannot keep two of its tabs from signing at once, so it cannot sign here.
        </p>
      ) : (
        <form className={ui.panel} onSubmit={submit} noValidate aria-label="Allow this market">
          <p>
            Your wallet can trade from the quantum account only on markets the account allows.
            Allowing this one takes your master secret and uses one of the account&rsquo;s one-time
            keys. Afterwards the wallet can deposit margin here within the daily limit, trade and
            close, and margin withdrawn from the market goes back to the account.
          </p>
          <SecretField
            account={account}
            value={secretText}
            onChange={setSecretText}
            onError={setError}
            purpose="this one message"
          />
          {signing.progress !== null && <Progress value={signing.progress} label={BUILDING_KEYS} />}
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={signing.building || tx.busy}>
              Sign and allow
            </button>
          </div>
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
          <TxStatus state={tx.state} steps={1} doneText="Market allowed." />
        </form>
      )}
    </section>
  );
}
