"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ChangeEvent } from "react";
import type { Address, Hex } from "viem";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import type { TxStep, useTransaction } from "@/hooks/useTransaction";
import { clientFor } from "@/lib/client";
import { formatUsdc } from "@/lib/format";
import {
  checkExecuted,
  describeMessage,
  masterFrom,
  parseBackup,
  sendAgain,
  signAndSend,
  treeForAccount,
} from "@/lib/quantumAccount";
import {
  isSignedMessage,
  PendingMessageError,
  QuantumReservationLostError,
  type PendingQuantumMessage,
  type QuantumCall,
} from "@/lib/oqa1/account";
import type { QuantumTree } from "@/lib/oqa1/oqa1";
import styles from "./QuantumAccountView.module.css";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";

/** Shown while the browser builds every one-time key. */
export const BUILDING_KEYS = "Building your quantum keys, about 20 seconds, keep this tab open";

type Tx = ReturnType<typeof useTransaction>;

export function Progress({ value, label }: { value: number; label: string }) {
  const id = useId();
  return (
    <div className={styles.progress}>
      <label htmlFor={id}>
        {label}&hellip; {Math.round(value * 100)}%
      </label>
      <progress id={id} max={1} value={value} />
    </div>
  );
}

export function FileButton({
  label,
  onChange,
}: {
  label: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const id = useId();
  return (
    <div className={styles.file}>
      <label htmlFor={id} className={ui.buttonQuiet}>
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept="application/json,.json"
        className={ui.visuallyHidden}
        onChange={onChange}
      />
    </div>
  );
}

/**
 * Where the master secret is typed or its backup file loaded, with the warning that a withdrawal
 * signed in another browser is not known here.
 */
export function SecretField({
  account,
  value,
  onChange,
  onError,
  purpose,
}: {
  account: Address;
  value: string;
  onChange: (value: string) => void;
  onError: (message: string | null) => void;
  /** What it signs, e.g. "this one withdrawal". */
  purpose: string;
}) {
  const ids = { input: useId(), hint: useId() };

  async function fromFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const backup = parseBackup(await file.text());
      if (backup.account.toLowerCase() !== account.toLowerCase()) {
        onError("That backup is for another account.");
        return;
      }
      onError(null);
      onChange(backup.master);
    } catch (e) {
      onError(e instanceof Error ? e.message : "This file is not a quantum account backup.");
    }
  }

  return (
    <>
      <div className={ui.field}>
        <label htmlFor={ids.input}>Master secret</label>
        <input
          id={ids.input}
          type="password"
          className={ui.input}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={ids.hint}
        />
        <p id={ids.hint} className={ui.hint}>
          Used in this browser to sign {purpose}, then cleared. It is never sent.
        </p>
        <p className={ui.warn}>
          Sign from one browser at a time. A withdrawal signed in another browser or device is not
          known here: if one is waiting there, finish it there first.
        </p>
      </div>
      <FileButton label="Load backup file" onChange={fromFile} />
    </>
  );
}

/**
 * The message shown, in the page's words, when the SDK refuses to sign a second message for the
 * account's next key, or drops a signature because that key's reservation changed meanwhile.
 */
export function plainly(error: unknown): never {
  if (error instanceof QuantumReservationLostError) {
    throw new Error(
      error.current && isSignedMessage(error.current)
        ? "Another tab or device finished this key's message while you were signing, so yours was not sent. Send the waiting message from your quantum account page."
        : "Another tab or device changed this key's message while you were signing, so yours was discarded and not sent. Try again.",
    );
  }
  if (error instanceof PendingMessageError) {
    throw new Error(
      isSignedMessage(error.pending)
        ? "A different signed message is waiting for this account's next key. Send it again from your quantum account page; nothing new was signed."
        : "This account's next key is kept for another message that was started and not signed. Finish it from your quantum account page; nothing new was signed.",
    );
  }
  throw error;
}

/**
 * Signing for `account` with its master secret: the key tree first (built once, with progress, then
 * kept), then a step that signs and sends through the SDK and counts as done only when the
 * account's Executed log says the call inside succeeded.
 */
export function useQuantumSigning(account: Address) {
  const network = useNetwork();
  const [progress, setProgress] = useState<number | null>(null);
  const [building, setBuilding] = useState(false);

  async function treeFrom(master: Hex): Promise<QuantumTree> {
    setBuilding(true);
    try {
      // A kept tree reports done at once: the bar shows only while keys are built.
      return await treeForAccount(network.KEY, account, master, (done) =>
        setProgress(done < 1 ? done : null),
      );
    } finally {
      setProgress(null);
      setBuilding(false);
    }
  }

  function step(label: string, tree: QuantumTree, call: QuantumCall): TxStep {
    return {
      label,
      send: () =>
        signAndSend(network.CHAIN_ID, clientFor(network.KEY), account, tree, call).catch(plainly),
      check: (receipt) => checkExecuted(account, receipt),
    };
  }

  return { progress, building, treeFrom, step };
}

/**
 * A message kept for the account's next one-time key that has not landed. Signed: its key has
 * signed it, so only that exact message ever goes, and it can always land while the key is the
 * account's next one. Only reserved: it was started and not signed (the page closed while it was
 * checked, say), so the key is kept for that call alone and the master secret finishes it.
 */
export function PendingMessage({
  account,
  message,
  tx,
}: {
  account: Address;
  message: PendingQuantumMessage;
  tx: Tx;
}) {
  if (!isSignedMessage(message)) {
    return <ReservedMessage account={account} message={message} tx={tx} />;
  }
  return <SignedMessage account={account} message={message} tx={tx} />;
}

function ReservedMessage({
  account,
  message,
  tx,
}: {
  account: Address;
  message: PendingQuantumMessage;
  tx: Tx;
}) {
  const m = useMarginSymbol();
  const queryClient = useQueryClient();
  const signing = useQuantumSigning(account);
  const [secretText, setSecretText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const what = describeMessage(message, m, formatUsdc);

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
    // Exactly the reserved call: the SDK signs only that with this key.
    const call = {
      target: message.target,
      value: message.value,
      data: message.data,
      gas: message.gas,
    };
    await tx.run([signing.step("Sign and send", tree, call)]);
    await queryClient.invalidateQueries({ queryKey: ["chain"] });
  }

  return (
    <form className={ui.panel} onSubmit={submit} noValidate aria-label="Finish the started message">
      <p className={ui.warn}>
        A message was started and not signed: {what}, for one-time key {message.leaf + 1}. This key
        is kept for it and signs nothing else: sign it with your master secret to finish it.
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
          Sign and send it
        </button>
      </div>
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
      <TxStatus state={tx.state} steps={1} doneText="Signed, sent and done." />
    </form>
  );
}

function SignedMessage({
  account,
  message,
  tx,
}: {
  account: Address;
  message: PendingQuantumMessage;
  tx: Tx;
}) {
  const network = useNetwork();
  const m = useMarginSymbol();
  const what = describeMessage(message, m, formatUsdc);
  return (
    <div className={ui.panel}>
      <p className={ui.warn}>
        A signed message has not landed yet: {what}, signed with one-time key {message.leaf + 1}.
        This key signs nothing else: send it again to finish it. Anyone may send it, and it goes
        exactly as signed.
      </p>
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.button}
          disabled={tx.busy}
          onClick={() =>
            void tx.run([
              {
                label: "Send again",
                send: () => sendAgain(network.CHAIN_ID, clientFor(network.KEY), account),
                check: (receipt) => checkExecuted(account, receipt),
              },
            ])
          }
        >
          Send it again
        </button>
      </div>
      <TxStatus state={tx.state} steps={1} doneText="Sent and done." />
    </div>
  );
}
