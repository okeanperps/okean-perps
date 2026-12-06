"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useId, useState } from "react";
import type { Address } from "viem";
import { useUsdcFunds } from "@/hooks/useAccount";
import { useTierReadiness } from "@/hooks/useLaunch";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { parseUsdcInput, usdcToInput } from "@/lib/amount";
import { formatDuration, formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import type { Tier } from "@/lib/indexer";
import { formatFee, type FoundPool } from "@/lib/launch";
import { TIER_INDEX, type TierParams } from "@/lib/trade";
import { approveUsdc, createMarket, registerPool } from "@/lib/tx";
import { Pill } from "./Pill";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const TIER_NAME: Record<Tier, string> = { guarded: "Guarded", standard: "Standard" };

interface Props {
  factory: Address;
  pool: FoundPool;
  params: Record<Tier, TierParams> | undefined;
  account: Address | undefined;
  usdc: Address | undefined;
  /** Readings the test-token launcher asks for; the suggested default. */
  cardinality: number | undefined;
  now: bigint;
}

function RegisterForm({ factory, pool, account, cardinality }: Props) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const tx = useTransaction();
  const value = text ?? (cardinality !== undefined ? String(cardinality) : "0");
  const readings = /^\d{1,5}$/.test(value) && Number(value) <= 65_535 ? Number(value) : null;

  return (
    <form
      className={ui.panel}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (readings === null) return;
        void tx.run([
          { label: "Register pool", send: () => registerPool(factory, pool.address, readings) },
        ]);
      }}
    >
      <p>
        Registering starts the factory&rsquo;s watch on this pool; each tier can launch once the
        pool has been watched long enough.
      </p>
      <div className={ui.field}>
        <label htmlFor={id}>Price readings the pool keeps</label>
        <input
          id={id}
          className={ui.input}
          inputMode="numeric"
          value={value}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={readings === null}
        />
        <p className={ui.hint}>
          A market prices from the pool&rsquo;s 30-minute average, which needs enough stored
          readings to reach 30 minutes back.
          {cardinality !== undefined &&
            ` ${cardinality} is what the test-token launcher asks for.`}{" "}
          Asking for more costs more gas, paid once now; 0 keeps what the pool has.
        </p>
        {readings === null && (
          <p role="alert" className={ui.error}>
            Enter a whole number from 0 to 65,535.
          </p>
        )}
      </div>
      <div className={ui.actions}>
        <button
          type="submit"
          className={ui.button}
          disabled={tx.busy || !account || readings === null}
        >
          Register pool
        </button>
      </div>
      {!account && <p className={ui.hint}>Connect a wallet to register.</p>}
      <TxStatus
        state={tx.state}
        steps={1}
        doneText="Pool registered. Its watch period has started."
      />
    </form>
  );
}

function CreateForm({
  factory,
  pool,
  params,
  account,
  usdc,
  ready,
}: Props & { params: Record<Tier, TierParams>; ready: Tier[] }) {
  const m = useMarginSymbol();
  const stakeId = useId();
  const [tier, setTier] = useState<Tier>(ready[0]!);
  const [text, setText] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  const funds = useUsdcFunds(usdc, account, factory);
  const minimum = params[tier].minCreatorStake;
  const stakeText = text ?? usdcToInput(minimum);
  const parsed = parseUsdcInput(stakeText, funds.data?.balance, m);
  const belowMinimum = parsed.ok && parsed.value < minimum;
  const needsApproval =
    parsed.ok && funds.data !== undefined && funds.data.allowance < parsed.value;

  function steps(stake: bigint): TxStep[] {
    const create: TxStep = {
      label: "Launch market",
      send: () => createMarket(factory, pool.address, TIER_INDEX[tier], stake),
    };
    return needsApproval && usdc
      ? [{ label: `Allow ${m}`, send: () => approveUsdc(usdc, factory, stake) }, create]
      : [create];
  }

  return (
    <form
      className={ui.panel}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!parsed.ok || belowMinimum) return;
        void tx.run(steps(parsed.value));
      }}
    >
      <fieldset className={ui.choices}>
        <legend>Tier</legend>
        {ready.map((t) => (
          <label key={t}>
            <input
              type="radio"
              name={`tier-${pool.address}`}
              checked={tier === t}
              onChange={() => {
                setTier(t);
                setText(null);
              }}
            />
            {TIER_NAME[t]}
          </label>
        ))}
      </fieldset>
      <div className={ui.field}>
        <label htmlFor={stakeId}>Creator stake ({m})</label>
        <input
          id={stakeId}
          className={ui.input}
          inputMode="decimal"
          autoComplete="off"
          value={stakeText}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={touched && (!parsed.ok || belowMinimum)}
        />
        <p className={ui.hint}>
          At least {formatUsdc(minimum)} {m} on {TIER_NAME[tier]}. The stake takes losses before any
          liquidity provider, and the market closes to new positions if it falls under the minimum.
          {funds.data && ` Wallet balance: ${formatUsdc(funds.data.balance)} ${m}.`}
          {needsApproval && ` You will first allow the factory to take this amount of ${m}.`}
        </p>
        {touched && (!parsed.ok || belowMinimum) && (
          <p role="alert" className={ui.error}>
            {parsed.ok ? `The stake must be at least ${formatUsdc(minimum)} ${m}.` : parsed.message}
          </p>
        )}
      </div>
      <div className={ui.actions}>
        <button type="submit" className={ui.button} disabled={tx.busy || !account}>
          Launch market
        </button>
      </div>
      {!account && <p className={ui.hint}>Connect a wallet to launch.</p>}
      <TxStatus
        state={tx.state}
        steps={parsed.ok ? steps(parsed.value).length : 1}
        doneText="Market launched. It appears on this pool in a moment."
      />
    </form>
  );
}

function Readiness(props: Props & { registeredAt: bigint }) {
  const m = useMarginSymbol();
  const { factory, pool, params, now, registeredAt } = props;
  const readiness = useTierReadiness(factory, pool.address, registeredAt, params);
  if (!params || readiness.isPending) {
    return (
      <p className={ui.hint} role="status">
        Checking each tier with the factory&hellip;
      </p>
    );
  }
  if (readiness.isError) {
    return <p className={ui.empty}>The factory did not answer just now. This refreshes shortly.</p>;
  }
  const ready = readiness.data.filter((r) => r.reason === null).map((r) => r.tier);
  return (
    <>
      <ul className={ui.list}>
        {readiness.data.map((r) => (
          <li key={r.tier} className={ui.panel}>
            <p className={ui.cardHead}>
              <strong>{TIER_NAME[r.tier]}</strong>
              {r.reason === null ? (
                <Pill tone="accent">Qualifies</Pill>
              ) : (
                <Pill tone="warn">Not yet</Pill>
              )}
            </p>
            {now < r.readyAt && (
              <p>
                Watch period ends at {formatUtc(r.readyAt)}, in {formatDuration(r.readyAt - now)}.
              </p>
            )}
            {r.moveCost !== null && (
              <p className={ui.hint}>
                Moving the price 2% costs {formatUsdc(r.moveCost)} {m} (at least{" "}
                {formatUsdc(params[r.tier].minMoveCost)} needed); the cap per side would be{" "}
                {formatUsdc(r.maxOpenInterest ?? 0n)} {m}.
              </p>
            )}
            {r.reason && <p className={ui.hint}>{r.reason}</p>}
          </li>
        ))}
      </ul>
      {ready.length > 0 && <CreateForm {...props} params={params} ready={ready} />}
    </>
  );
}

/** One of the token's USDC pools, with the step it is at: register, wait, or launch. */
export function PoolCard(props: Props) {
  const m = useMarginSymbol();
  const { pool } = props;
  return (
    <li className={ui.card}>
      <div className={ui.cardHead}>
        <h3>{formatFee(pool.fee)} pool</h3>
        <span className={`num ${ui.muted}`}>{shortAddress(pool.address)}</span>
        {pool.market ? (
          <Pill tone="accent">Has a market</Pill>
        ) : pool.registeredAt !== null ? (
          <Pill>Registered</Pill>
        ) : null}
      </div>
      <p className={ui.hint}>
        Holds {formatUsdc(pool.usdcBalance)} {m}.
      </p>
      {pool.tooFine ? (
        <p className={ui.hint}>
          This fee level&rsquo;s price steps are too fine for a market. Use a pool with a fee of
          0.05% or more.
        </p>
      ) : pool.market ? (
        <p>
          <Link href={`/markets/?market=${pool.market}`}>Trade this market</Link>. A pool has one
          market; it can be replaced only once that market is inactive.
        </p>
      ) : pool.registeredAt === null ? (
        <RegisterForm {...props} />
      ) : (
        <>
          <p className={ui.hint}>Registered at {formatUtc(pool.registeredAt)}.</p>
          <Readiness {...props} registeredAt={pool.registeredAt} />
        </>
      )}
    </li>
  );
}
