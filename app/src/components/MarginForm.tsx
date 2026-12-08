"use client";

import { useId, useState } from "react";
import type { Address } from "viem";
import { useUsdcFunds } from "@/hooks/useAccount";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { parseUsdcInput, usdcToInput } from "@/lib/amount";
import { formatUsdc } from "@/lib/format";
import { approveUsdc, depositMargin, withdrawMargin } from "@/lib/tx";
import { TxStatus } from "./TxStatus";
import styles from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useTradingThrough } from "@/hooks/useQuantum";

/** Add margin from the wallet, or withdraw free margin back to it. */
export function MarginForm({
  mode,
  market,
  account,
  usdc,
  withdrawable,
}: {
  mode: "add" | "withdraw";
  market: Address;
  account: Address;
  usdc: Address | undefined;
  withdrawable: bigint;
}) {
  const m = useMarginSymbol();
  // Through a quantum account the margin comes from the account, not the wallet.
  const from = useTradingThrough() === null ? "Wallet" : "Quantum account";
  const inputId = useId();
  const hintId = useId();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  const funds = useUsdcFunds(mode === "add" ? usdc : undefined, account, market);

  const max = mode === "add" ? funds.data?.balance : withdrawable;
  const parsed = parseUsdcInput(text, max, m);
  const needsApproval =
    mode === "add" && parsed.ok && funds.data !== undefined && funds.data.allowance < parsed.value;

  function steps(amount: bigint): TxStep[] {
    if (mode === "withdraw") {
      return [{ label: "Withdraw margin", send: () => withdrawMargin(market, amount) }];
    }
    const deposit: TxStep = { label: "Add margin", send: () => depositMargin(market, amount) };
    return needsApproval && usdc
      ? [{ label: `Allow ${m}`, send: () => approveUsdc(usdc, market, amount) }, deposit]
      : [deposit];
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!parsed.ok) return;
    if (await tx.run(steps(parsed.value))) {
      setText("");
      setTouched(false);
    }
  }

  const label = mode === "add" ? "Add margin" : "Withdraw margin";
  const plannedSteps = parsed.ok ? steps(parsed.value).length : 1;

  return (
    <form className={styles.panel} onSubmit={submit} noValidate>
      <div className={styles.field}>
        <label htmlFor={inputId}>Amount ({m})</label>
        <div className={styles.inputRow}>
          <input
            id={inputId}
            className={styles.input}
            inputMode="decimal"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-describedby={hintId}
            aria-invalid={touched && !parsed.ok}
          />
          <button
            type="button"
            className={styles.buttonQuiet}
            disabled={max === undefined || max === 0n}
            onClick={() => max !== undefined && setText(usdcToInput(max))}
          >
            Max
          </button>
        </div>
        <p id={hintId} className={styles.hint}>
          {mode === "add"
            ? funds.data
              ? `${from} balance: ${formatUsdc(funds.data.balance)} ${m}.`
              : `Reading your ${m} balance…`
            : `Free to withdraw: ${formatUsdc(withdrawable)} ${m}.`}
          {needsApproval && ` You will first allow the market to take this amount of ${m}.`}
        </p>
        {touched && !parsed.ok && (
          <p role="alert" className={styles.error}>
            {parsed.message}
          </p>
        )}
      </div>
      <div className={styles.actions}>
        <button type="submit" className={styles.button} disabled={tx.busy}>
          {label}
        </button>
      </div>
      <TxStatus
        state={tx.state}
        steps={plannedSteps}
        doneText={mode === "add" ? "Margin added." : "Margin withdrawn."}
      />
    </form>
  );
}
