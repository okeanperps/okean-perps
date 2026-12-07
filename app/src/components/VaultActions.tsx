"use client";

import { useId, useState } from "react";
import type { Address } from "viem";
import { useUsdcFunds } from "@/hooks/useAccount";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { parseUsdcInput, usdcToInput } from "@/lib/amount";
import { formatShares, formatUsdc } from "@/lib/format";
import { approveUsdc, depositLiquidity, requestWithdrawal, withdrawLiquidity } from "@/lib/tx";
import {
  requestStatus,
  sharesForDeposit,
  withdrawalPayout,
  writeOffPending,
  type VaultAccount,
  type VaultFigures,
} from "@/lib/vault";
import { requestText } from "./LiquidityList";
import { FormRiskNotice } from "./RiskNotice";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

interface Props {
  market: Address;
  account: Address;
  usdc: Address | undefined;
  figures: VaultFigures;
  mine: VaultAccount;
  /** Unix seconds, UTC. */
  now: bigint;
}

function AmountField({
  label,
  text,
  setText,
  max,
  hint,
  error,
}: {
  label: string;
  text: string;
  setText: (text: string) => void;
  max: bigint | undefined;
  hint: React.ReactNode;
  error: string | null;
}) {
  const inputId = useId();
  const hintId = useId();
  return (
    <div className={ui.field}>
      <label htmlFor={inputId}>{label}</label>
      <div className={ui.inputRow}>
        <input
          id={inputId}
          className={ui.input}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={hintId}
          aria-invalid={error !== null}
        />
        <button
          type="button"
          className={ui.buttonQuiet}
          disabled={max === undefined || max === 0n}
          onClick={() => max !== undefined && setText(usdcToInput(max))}
        >
          Max
        </button>
      </div>
      <p id={hintId} className={ui.hint}>
        {hint}
      </p>
      {error !== null && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
    </div>
  );
}

function DepositForm({ market, account, usdc, figures }: Omit<Props, "mine" | "now">) {
  const m = useMarginSymbol();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  const funds = useUsdcFunds(usdc, account, market);

  const parsed = parseUsdcInput(text, funds.data?.balance, m);
  const shares = parsed.ok ? sharesForDeposit(parsed.value, figures) : null;
  const needsApproval =
    parsed.ok && funds.data !== undefined && funds.data.allowance < parsed.value;

  function steps(amount: bigint): TxStep[] {
    const deposit: TxStep = {
      label: "Deposit liquidity",
      send: () => depositLiquidity(market, amount),
    };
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

  return (
    <form className={ui.panel} onSubmit={submit} noValidate aria-label="Deposit liquidity">
      <AmountField
        label={`Deposit (${m})`}
        text={text}
        setText={setText}
        max={funds.data?.balance}
        error={touched && !parsed.ok ? parsed.message : null}
        hint={
          <>
            {funds.data
              ? `Wallet balance: ${formatUsdc(funds.data.balance)} ${m}.`
              : `Reading your ${m} balance…`}
            {shares !== null && ` You would get about ${formatShares(shares)} shares.`}
            {writeOffPending(figures) &&
              ` This vault's liquidity has fallen to zero, so the ${formatShares(figures.totalShares)} shares issued are worth nothing. They are written off when this deposit goes in, and it gets one share per ${m}.`}
            {needsApproval && ` You will first allow the market to take this amount of ${m}.`}
          </>
        }
      />
      {figures.priceStatus !== "live" && (
        <p className={ui.warn}>
          Deposits open only while this market&rsquo;s price is live. Withdrawals stay open.
        </p>
      )}
      <p className={ui.hint}>
        Providing liquidity makes this account a backer of the market: it can never trade this
        market or post margin here. Use a different account to trade it.
      </p>
      <FormRiskNotice form="vault" />
      <div className={ui.actions}>
        <button type="submit" className={ui.button} disabled={tx.busy}>
          Deposit
        </button>
      </div>
      <TxStatus
        state={tx.state}
        steps={parsed.ok ? steps(parsed.value).length : 1}
        doneText="Liquidity deposited."
      />
    </form>
  );
}

function RequestForm({ market, mine }: Pick<Props, "market" | "mine">) {
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  const parsed = parseUsdcInput(text, mine.shares, "Shares");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!parsed.ok) return;
    const shares = parsed.value;
    if (
      await tx.run([{ label: "Request withdrawal", send: () => requestWithdrawal(market, shares) }])
    ) {
      setText("");
      setTouched(false);
    }
  }

  return (
    <form className={ui.panel} onSubmit={submit} noValidate aria-label="Request a withdrawal">
      <AmountField
        label="Shares to withdraw"
        text={text}
        setText={setText}
        max={mine.shares}
        error={touched && !parsed.ok ? parsed.message : null}
        hint={
          <>
            You hold {formatShares(mine.shares)} shares.
            {mine.request && " A new request replaces the current one and restarts its wait."}
          </>
        }
      />
      <div className={ui.actions}>
        <button type="submit" className={ui.button} disabled={tx.busy}>
          Request withdrawal
        </button>
      </div>
      <TxStatus state={tx.state} steps={1} doneText="Withdrawal requested." />
    </form>
  );
}

function WithdrawNow({ market, figures, mine }: Pick<Props, "market" | "figures" | "mine">) {
  const m = useMarginSymbol();
  const tx = useTransaction();
  const { value, payout, capped } = withdrawalPayout(mine.request!.shares, figures);
  return (
    <div className={ui.panel}>
      <p>
        Withdrawing now pays about{" "}
        <span className="num">
          {formatUsdc(payout)} {m}
        </span>
        {capped && (
          <>
            {" "}
            of the{" "}
            <span className="num">
              {formatUsdc(value)} {m}
            </span>{" "}
            these shares are worth. The rest is backing open positions; its shares stay requested
            until the window closes, and can be taken as positions close
          </>
        )}
        .
      </p>
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.button}
          disabled={tx.busy || payout === 0n}
          onClick={() =>
            void tx.run([{ label: "Withdraw liquidity", send: () => withdrawLiquidity(market) }])
          }
        >
          Withdraw
        </button>
      </div>
      <TxStatus state={tx.state} steps={1} doneText="Liquidity withdrawn." />
    </div>
  );
}

/** The connected account's shares in one vault, with deposit and the two-step withdrawal. */
export function VaultActions(props: Props) {
  const m = useMarginSymbol();
  const { mine, now, figures } = props;
  const trades = mine.margin !== 0n || mine.size !== 0n;
  const requestState = mine.request ? requestStatus(mine.request, now) : null;

  return (
    <div className={ui.card}>
      <dl className={ui.stats}>
        <div>
          <dt>Your shares</dt>
          <dd>{formatShares(mine.shares)}</dd>
        </div>
        <div>
          <dt>Value at withdrawal price</dt>
          <dd>
            {formatUsdc(mine.value)} {m}
          </dd>
        </div>
      </dl>
      {mine.request && <p className={ui.status}>{requestText(mine.request, now)}</p>}

      {mine.writtenOff && (
        <p className={ui.warn}>
          Your shares in this vault were written off when its liquidity fell to zero, so your
          balance reads zero. They were worth nothing; your withdrawal request for them was dropped.
        </p>
      )}

      {figures.windDownOpensAt !== null ? (
        <p className={ui.warn}>
          Deposits are closed: this market is winding down. Requesting and taking withdrawals stay
          open.
        </p>
      ) : trades ? (
        <p className={ui.warn}>
          This account has {mine.size !== 0n ? "an open position" : "margin"} in this market, so it
          cannot provide liquidity here: one account cannot both trade a market and back it. Close
          the position and withdraw the margin first, or deposit from another account.
        </p>
      ) : (
        <DepositForm {...props} />
      )}

      {requestState === "open" && <WithdrawNow {...props} />}
      {mine.shares > 0n && <RequestForm {...props} />}
      {mine.shares === 0n && !mine.request && !mine.writtenOff && (
        <p className={ui.hint}>This account holds no shares in this vault.</p>
      )}
    </div>
  );
}
