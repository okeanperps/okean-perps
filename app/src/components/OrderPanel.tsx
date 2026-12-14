"use client";

import { useId, useRef, useState } from "react";
import type { Address } from "viem";
import { useUsdcFunds } from "@/hooks/useAccount";
import { useLiquidationAfter, useTradePreview } from "@/hooks/useTrade";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import type { AccountPosition } from "@/lib/account";
import { parseAmountInput, parseUsdcInput, usdcToInput } from "@/lib/amount";
import { formatBps, formatPrice, formatUsdc, WAD_DECIMALS } from "@/lib/format";
import { notionalUsdc } from "@/lib/markets";
import {
  BPS,
  expectedFill,
  leverageOf,
  limitPrice,
  marginFor,
  marginRule,
  marginToAdd,
  MARGIN_BUFFER_BPS,
  positionAfter,
  readOrderProgress,
  tradingFeeFor,
  type OrderProgress,
  type TradeMarket,
} from "@/lib/trade";
import { clientFor } from "@/lib/client";
import { approveUsdc, depositMargin, openTrade } from "@/lib/tx";
import { FormRiskNotice } from "./RiskNotice";
import { TxStatus } from "./TxStatus";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useTradingThrough } from "@/hooks/useQuantum";
import { useNetwork } from "@/hooks/useNetwork";
import { TestDollarClaim } from "./TestDollarClaim";

type Side = "long" | "short";
const SLIPPAGES = [50n, 100n, 200n] as const;
const SIZE_SCALE = 10n ** 30n;

function formatLeverage(bps: bigint) {
  return `${(Number(bps) / 10_000).toFixed(1)}x`;
}

/** Profit or loss, in USDC, of closing `closed` (signed by side) entered at `entry` at `price`. */
function pnlOf(closed: bigint, entry: bigint, price: bigint): bigint {
  return (closed * (price - entry)) / SIZE_SCALE;
}

export function OrderPanel({
  market,
  account,
  position,
  backer,
  usdc,
}: {
  market: TradeMarket;
  account: Address | undefined;
  position: AccountPosition | null;
  backer: boolean;
  usdc: Address | undefined;
}) {
  const m = useMarginSymbol();
  const network = useNetwork().KEY;
  // Through a quantum account the margin comes from the account, not the wallet.
  const from = useTradingThrough() === null ? "Wallet" : "Quantum account";
  const ids = { size: useId(), leverage: useId(), margin: useId(), hint: useId() };
  const [side, setSide] = useState<Side>("long");
  const [sizeText, setSizeText] = useState("");
  const [leverageChoice, setLeverage] = useState<bigint | null>(null);
  const [slippage, setSlippage] = useState<bigint>(100n);
  const [marginText, setMarginText] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  // Set from the first press until the steps start, so a second press sends nothing.
  const submitting = useRef(false);
  const funds = useUsdcFunds(usdc, account, market.info.address);

  const buy = side === "long";
  const maxLeverage = buy ? market.maxLeverageBps.long : market.maxLeverageBps.short;
  const minLeverage = maxLeverage < BPS ? maxLeverage : BPS;
  const leverage =
    leverageChoice === null || leverageChoice > maxLeverage
      ? maxLeverage
      : leverageChoice < minLeverage
        ? minLeverage
        : leverageChoice;

  const size = parseAmountInput(sizeText, WAD_DECIMALS, "Sizes");
  const delta = size.ok ? (buy ? size.value : -size.value) : 0n;
  const before = {
    size: position?.size ?? 0n,
    entryPrice: position?.entryPrice ?? 0n,
    margin: position?.margin ?? 0n,
    pendingFunding: position?.pendingFunding ?? 0n,
  };
  const fill = expectedFill(buy, market.price, market.reference);
  const limit = limitPrice(buy, fill, slippage);
  const newSize = before.size + delta;
  const absNew = newSize < 0n ? -newSize : newSize;
  const valuedAt = fill > market.price ? fill : market.price;
  // What the leverage picked asks. The market itself may ask more: on the side a trade crowds,
  // the leverage it allows steps down with the trade's own size, and fees come first.
  const chosen = marginFor(notionalUsdc(absNew, valuedAt), leverage);
  const fee = tradingFeeFor(delta, fill, market.tradingFeeBps);
  const rule = size.ok ? marginRule(market, before, delta, fill) : null;
  const canCheck = size.ok && account !== undefined && !backer;
  const preview = useTradePreview(market.info.address, account, delta, limit, canCheck);
  const check = canCheck && preview.data ? preview.data : null;
  const suggested = rule
    ? marginToAdd({ rule, check, chosen, margin: before.margin - before.pendingFunding })
    : 0n;

  const marginInput = marginText ?? (suggested > 0n ? usdcToInput(suggested) : "");
  const margin =
    marginInput.trim() === ""
      ? ({ ok: true, value: 0n } as const)
      : parseUsdcInput(marginInput, funds.data?.balance, m);
  const addMargin = margin.ok ? margin.value : 0n;
  const needsApproval =
    addMargin > 0n && funds.data !== undefined && funds.data.allowance < addMargin;

  // Before the market can simulate (margin still to add), PnL and fees are estimated at the
  // expected fill; the trade itself is simulated again before the wallet is asked to sign.
  const held = before.size < 0n ? -before.size : before.size;
  const reduced =
    size.ok && before.size !== 0n && before.size > 0n !== buy
      ? size.value < held
        ? size.value
        : held
      : 0n;
  const estimatedPnl = pnlOf(before.size > 0n ? reduced : -reduced, before.entryPrice, fill);
  const simulated = check?.ok ? check.result : null;
  const after = size.ok
    ? positionAfter({ ...before, margin: before.margin + addMargin }, delta, {
        fillPrice: simulated?.fillPrice ?? fill,
        realizedPnl: simulated?.realizedPnl ?? estimatedPnl,
        profitPaid: simulated?.profitPaid ?? (estimatedPnl > 0n ? estimatedPnl : 0n),
        fees: simulated
          ? simulated.tradingFee + simulated.skewFee
          : rule
            ? rule.tradingFee + rule.skewFee
            : fee,
      })
    : null;
  const liquidation = useLiquidationAfter(market.info.address, after);
  const leverageAfter = after ? leverageOf(after.size, market.price, after.margin) : null;

  const opening =
    size.ok &&
    (absNew > held || (newSize !== 0n && newSize > 0n !== before.size > 0n && before.size !== 0n));
  // Winding down, the market only lets a position shrink: with none, or on the side that adds to
  // it, nothing can be sent, so the reason shows before a size is typed.
  const windingDown = market.windDownOpensAt !== null;
  const wouldAdd = size.ok ? opening : before.size === 0n || buy === before.size > 0n;
  const blocked: string | null =
    account === undefined
      ? "Connect a wallet to trade."
      : backer
        ? "This account backs this market, as its creator or a liquidity provider, so it cannot trade it. Use another account to trade."
        : windingDown && wouldAdd
          ? before.size === 0n
            ? "This market is winding down, so it is close-only: new positions are closed."
            : "This market is winding down, so it is close-only: adding to your position is closed. Reducing it with the other side, or closing it, stays open."
          : market.priceStatus !== "live" && opening
            ? `New positions and increases are closed while the price is ${market.priceStatus === "paused" ? "paused" : "close only"}. Closing and margin withdrawals stay open.`
            : null;

  /**
   * The order's steps. With `start`, what the chain held when the order was sent, each step can
   * tell whether it already went through, so trying a failed step again never allows, deposits
   * or trades twice.
   */
  function steps(start: OrderProgress | null = null): TxStep[] {
    const target = market.info.address;
    const progress = () => readOrderProgress(clientFor(network), target, usdc!, account!);
    const known = start !== null && usdc !== undefined && account !== undefined;
    const list: TxStep[] = [];
    if (needsApproval && usdc) {
      list.push({
        label: `Allow ${m}`,
        send: () => approveUsdc(usdc, target, addMargin),
        done: known ? async () => (await progress()).allowance >= addMargin : undefined,
      });
    }
    if (addMargin > 0n) {
      list.push({
        label: "Add margin",
        send: () => depositMargin(target, addMargin),
        done: known ? async () => (await progress()).margin >= start.margin + addMargin : undefined,
      });
    }
    list.push({
      label: buy ? "Buy" : "Sell",
      send: () => openTrade(target, delta, limit),
      done: known ? async () => (await progress()).size === start.size + delta : undefined,
    });
    return list;
  }

  function cleared(ok: boolean) {
    if (!ok) return;
    setSizeText("");
    setMarginText(null);
    setTouched(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!size.ok || !margin.ok || blocked || tx.busy || submitting.current) return;
    submitting.current = true;
    try {
      let start: OrderProgress | null = null;
      if (usdc && account) {
        // Read once, before anything is sent, so a retry can tell what already went through.
        start = await readOrderProgress(
          clientFor(network),
          market.info.address,
          usdc,
          account,
        ).catch(() => null);
      }
      cleared(await tx.run(steps(start)));
    } finally {
      submitting.current = false;
    }
  }

  const sizeError = touched && !size.ok ? size.message : null;
  const marginError = touched && !margin.ok ? margin.message : null;

  return (
    <form className={styles.panel} onSubmit={submit} noValidate aria-labelledby="order-title">
      <h2 id="order-title">Order</h2>

      <div className={styles.sides} role="radiogroup" aria-label="Side">
        {(["long", "short"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={side === s}
            className={s === "long" ? styles.sideLong : styles.sideShort}
            onClick={() => setSide(s)}
          >
            {s === "long" ? "Long" : "Short"}
          </button>
        ))}
      </div>

      <div className={ui.field}>
        <label htmlFor={ids.size}>Size ({market.info.symbol ?? "tokens"})</label>
        <input
          id={ids.size}
          className={ui.input}
          inputMode="decimal"
          autoComplete="off"
          value={sizeText}
          onChange={(e) => setSizeText(e.target.value)}
          aria-invalid={sizeError !== null}
        />
        <p className={ui.hint}>
          {size.ok
            ? `About ${formatUsdc(notionalUsdc(size.value, fill))} ${m} at ${formatPrice(fill)}.`
            : `Smallest position: ${formatUsdc(market.minPositionNotional)} ${m}.`}
        </p>
        {sizeError && (
          <p role="alert" className={ui.error}>
            {sizeError}
          </p>
        )}
      </div>

      <div className={ui.field}>
        <label htmlFor={ids.leverage}>
          Leverage: <span className="num">{formatLeverage(leverage)}</span>
        </label>
        <input
          id={ids.leverage}
          type="range"
          min={Number(minLeverage)}
          max={Number(maxLeverage)}
          step={500}
          value={Number(leverage)}
          onChange={(e) => setLeverage(BigInt(e.target.value))}
          aria-valuetext={formatLeverage(leverage)}
          className={styles.slider}
        />
        <p className={ui.hint}>
          Up to {formatLeverage(maxLeverage)} for a {side} now, as the market reports it; the
          crowded side gets less as the skew grows.
        </p>
      </div>

      <div className={ui.field}>
        <label htmlFor={ids.margin}>Margin to add ({m})</label>
        <input
          id={ids.margin}
          className={ui.input}
          inputMode="decimal"
          autoComplete="off"
          value={marginInput}
          onChange={(e) => setMarginText(e.target.value)}
          aria-describedby={ids.hint}
          aria-invalid={marginError !== null}
        />
        <p id={ids.hint} className={ui.hint}>
          {position ? `In this market now: ${formatUsdc(position.margin)} ${m}. ` : ""}
          {funds.data ? `${from} balance: ${formatUsdc(funds.data.balance)} ${m}.` : ""}
          {needsApproval && ` You will first allow the market to take this amount of ${m}.`}
        </p>
        {check && !check.ok && marginText === null && suggested > 0n && (
          <p className={ui.hint}>
            The market asks {formatUsdc(check.required)} {m} of margin for the position after this
            trade, at the leverage its skew then allows. The margin to add also covers the fees and{" "}
            {formatBps(MARGIN_BUFFER_BPS)} more in case the price moves before it runs.
          </p>
        )}
        {marginError && (
          <p role="alert" className={ui.error}>
            {marginError}
          </p>
        )}
        <TestDollarClaim network={network} token={usdc} needed={addMargin} />
      </div>

      <fieldset className={styles.slippage}>
        <legend>Worst price accepted</legend>
        {SLIPPAGES.map((bps) => (
          <label key={bps.toString()}>
            <input
              type="radio"
              name="slippage"
              checked={slippage === bps}
              onChange={() => setSlippage(bps)}
            />
            {formatBps(bps)}
          </label>
        ))}
      </fieldset>

      {size.ok && (
        <dl className={ui.stats}>
          <div>
            <dt>Fill price</dt>
            <dd>
              {simulated ? "" : "about "}
              {formatPrice(simulated?.fillPrice ?? fill)}
            </dd>
          </div>
          <div>
            <dt>{buy ? "Fills no higher than" : "Fills no lower than"}</dt>
            <dd>{formatPrice(limit)}</dd>
          </div>
          <div>
            <dt>Trading fee</dt>
            <dd>
              {formatUsdc(simulated?.tradingFee ?? fee)} {m}
            </dd>
          </div>
          <div>
            <dt>Skew fee</dt>
            <dd>{simulated ? `${formatUsdc(simulated.skewFee)} ${m}` : "Set when simulated"}</dd>
          </div>
          <div>
            <dt>Leverage after</dt>
            <dd>{leverageAfter === null ? "None" : formatLeverage(leverageAfter)}</dd>
          </div>
          <div>
            <dt>Liquidation price after</dt>
            <dd>
              {after?.size === 0n
                ? "None"
                : liquidation.data === undefined
                  ? "Reading…"
                  : liquidation.data === null
                    ? "None"
                    : formatPrice(liquidation.data)}
            </dd>
          </div>
        </dl>
      )}
      {size.ok && !simulated && (
        <p className={ui.hint}>
          {canCheck && preview.isError
            ? "The market would refuse this trade now; sending it shows the reason."
            : "Figures marked about are estimates at the expected fill. The market simulates the trade again before your wallet is asked to sign."}
        </p>
      )}

      {blocked && <p className={ui.warn}>{blocked}</p>}
      <FormRiskNotice form="trade" />
      <div className={ui.actions}>
        <button type="submit" className={ui.button} disabled={tx.busy || blocked !== null}>
          {buy ? "Buy / Long" : "Sell / Short"}
        </button>
      </div>
      <TxStatus
        state={tx.state}
        doneText="Trade done."
        onRetry={() => void tx.retry().then(cleared)}
      />
    </form>
  );
}
