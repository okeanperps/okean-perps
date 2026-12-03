"use client";

import { useState } from "react";
import type { Address } from "viem";
import type { AccountPosition } from "@/lib/account";
import { formatPrice, formatSignedUsdc, formatSize, formatUsdc, shortAddress } from "@/lib/format";
import { ClosePanel } from "./ClosePanel";
import { MarginForm } from "./MarginForm";
import { PriceStatusPill, TierPill } from "./MarketPills";
import styles from "./ui.module.css";

type Panel = "close" | "add" | "withdraw" | null;

export function PositionCard({
  position,
  account,
  canAct,
  usdc,
}: {
  position: AccountPosition;
  account: Address;
  canAct: boolean;
  usdc: Address | undefined;
}) {
  const [open, setOpen] = useState<Panel>(null);
  const { market, size } = position;
  const name = market.symbol ?? shortAddress(market.token);
  const side = size > 0n ? "Long" : size < 0n ? "Short" : null;
  const toggle = (panel: Exclude<Panel, null>) => setOpen((v) => (v === panel ? null : panel));

  return (
    <li className={styles.card}>
      <div className={styles.cardHead}>
        <h3>{name}</h3>
        <TierPill tier={market.tier} />
        <PriceStatusPill status={position.priceStatus} />
      </div>

      {position.liquidatable && (
        <p className={styles.warn} role="alert">
          Below maintenance: anyone can liquidate part or all of this position now. Add margin or
          close it to avoid that.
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
              <dt>PnL after funding</dt>
              <dd>{formatSignedUsdc(position.equity - position.margin)} USDC</dd>
            </div>
            <div>
              <dt>Funding due</dt>
              <dd>
                {position.pendingFunding === 0n
                  ? "None"
                  : position.pendingFunding > 0n
                    ? `You pay ${formatUsdc(position.pendingFunding)} USDC`
                    : `You receive ${formatUsdc(-position.pendingFunding)} USDC`}
              </dd>
            </div>
            <div>
              <dt>Equity</dt>
              <dd>{formatSignedUsdc(position.equity)} USDC</dd>
            </div>
            <div>
              <dt>Maintenance</dt>
              <dd>{formatUsdc(position.maintenance)} USDC</dd>
            </div>
          </>
        )}
        <div>
          <dt>Margin</dt>
          <dd>{formatUsdc(position.margin)} USDC</dd>
        </div>
        <div>
          <dt>Free to withdraw</dt>
          <dd>{formatUsdc(position.withdrawable)} USDC</dd>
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
