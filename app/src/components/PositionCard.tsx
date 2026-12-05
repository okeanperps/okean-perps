"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useState } from "react";
import type { Address } from "viem";
import type { AccountPosition } from "@/lib/account";
import {
  formatPrice,
  formatSignedUsdc,
  formatSize,
  formatUsdc,
  formatUtc,
  shortAddress,
} from "@/lib/format";
import { LIQUIDATION_TERMS } from "@/lib/windDown";
import { ClosePanel } from "./ClosePanel";
import { MarginForm } from "./MarginForm";
import { PriceStatusPill, TierPill } from "./MarketPills";
import styles from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

type Panel = "close" | "add" | "withdraw" | null;

export function PositionCard({
  position,
  account,
  canAct,
  usdc,
  linkToTrade = true,
}: {
  position: AccountPosition;
  account: Address;
  canAct: boolean;
  usdc: Address | undefined;
  /** False on the market's own trade page. */
  linkToTrade?: boolean;
}) {
  const m = useMarginSymbol();
  const [open, setOpen] = useState<Panel>(null);
  const { market, size } = position;
  const name = market.symbol ?? shortAddress(market.token);
  const side = size > 0n ? "Long" : size < 0n ? "Short" : null;
  const toggle = (panel: Exclude<Panel, null>) => setOpen((v) => (v === panel ? null : panel));

  return (
    <li className={styles.card}>
      <div className={styles.cardHead}>
        <h3>
          {linkToTrade ? <Link href={`/trade/?market=${market.address}`}>{name}</Link> : name}
        </h3>
        <TierPill tier={market.tier} />
        <PriceStatusPill status={position.priceStatus} />
      </div>

      {position.liquidatable && (
        <p className={styles.warn} role="alert">
          Below maintenance: anyone can liquidate part or all of this position now. Add margin or
          close it to avoid that.
        </p>
      )}
      {position.liquidatable && (
        <p className={styles.hint}>
          A liquidation charges a fee of {Number(LIQUIDATION_TERMS.feeBps) / 100}% of the size it
          closes, at the mark, from your margin: half goes to whoever liquidates, up to{" "}
          {formatUsdc(LIQUIDATION_TERMS.bountyCap)} {m}, and the rest to insurance. If your margin
          cannot pay the fee, insurance pays the liquidator instead: the fee that was due, at most{" "}
          {formatUsdc(LIQUIDATION_TERMS.underwaterBounty)} {m}.
        </p>
      )}
      {side && position.windDownOpensAt !== null && (
        <p className={styles.hint}>
          This market is winding down: you can reduce or close this position, but not add to it.
          From {formatUtc(position.windDownOpensAt)}, anyone can close it, at the price your own
          close would get, with no fees.
        </p>
      )}

      <dl className={styles.stats}>
        <div>
          <dt>Position</dt>
          <dd className={size > 0n ? styles.long : size < 0n ? styles.short : styles.muted}>
            {side ? `${side} ${formatSize(size < 0n ? -size : size)}` : "None"}
          </dd>
        </div>
        {side && (
          <>
            <div>
              <dt>Entry price</dt>
              <dd>{formatPrice(position.entryPrice)}</dd>
            </div>
            <div>
              <dt>Mark price</dt>
              <dd>{formatPrice(position.markPrice)}</dd>
            </div>
            <div>
              <dt>Liquidation price</dt>
              <dd>
                {position.liquidationPrice === null
                  ? "None"
                  : `${size > 0n ? "At or below" : "At or above"} ${formatPrice(position.liquidationPrice)}`}
              </dd>
            </div>
            <div>
              <dt>PnL after funding</dt>
              <dd>
                {formatSignedUsdc(position.equity - position.margin)} {m}
              </dd>
            </div>
            <div>
              <dt>Funding due</dt>
              <dd>
                {position.pendingFunding === 0n
                  ? "None"
                  : position.pendingFunding > 0n
                    ? `You pay ${formatUsdc(position.pendingFunding)} ${m}`
                    : `You receive ${formatUsdc(-position.pendingFunding)} ${m}`}
              </dd>
            </div>
            <div>
              <dt>Equity</dt>
              <dd>
                {formatSignedUsdc(position.equity)} {m}
              </dd>
            </div>
            <div>
              <dt>Maintenance</dt>
              <dd>
                {formatUsdc(position.maintenance)} {m}
              </dd>
            </div>
          </>
        )}
        <div>
          <dt>Margin</dt>
          <dd>
            {formatUsdc(position.margin)} {m}
          </dd>
        </div>
        <div>
          <dt>Free to withdraw</dt>
          <dd>
            {formatUsdc(position.withdrawable)} {m}
          </dd>
        </div>
      </dl>

      <div className={styles.actions}>
        {side && (
          <button
            type="button"
            className={styles.buttonQuiet}
            aria-expanded={open === "close"}
            onClick={() => toggle("close")}
          >
            {canAct ? "Close" : "Close preview"}
          </button>
        )}
        {canAct && (
          <>
            <button
              type="button"
              className={styles.buttonQuiet}
              aria-expanded={open === "add"}
              onClick={() => toggle("add")}
            >
              Add margin
            </button>
            <button
              type="button"
              className={styles.buttonQuiet}
              aria-expanded={open === "withdraw"}
              onClick={() => toggle("withdraw")}
              disabled={position.withdrawable === 0n}
            >
              Withdraw margin
            </button>
          </>
        )}
      </div>

      {open === "close" && side && (
        <ClosePanel market={market.address} account={account} size={size} canAct={canAct} />
      )}
      {(open === "add" || open === "withdraw") && canAct && (
        <MarginForm
          mode={open}
          market={market.address}
          account={account}
          usdc={usdc}
          withdrawable={position.withdrawable}
        />
      )}
    </li>
  );
}
