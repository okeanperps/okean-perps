"use client";

import { AppLink as Link } from "@/components/AppLink";
import type { Address } from "viem";
import { useUsdcAddress } from "@/hooks/useAccount";
import { useNow } from "@/hooks/useNow";
import { useVault } from "@/hooks/useVault";
import { useConnection } from "@/hooks/useWallet";
import { formatDuration, formatFixed, formatUsdc, formatShares, shortAddress } from "@/lib/format";
import { shareValue, type VaultFigures } from "@/lib/vault";
import { PriceStatusPill, TierPill } from "./MarketPills";
import { Pill } from "./Pill";
import { VaultActions } from "./VaultActions";
import { VaultHistory } from "./VaultHistory";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { WindDownPanel, WindDownPill } from "./WindDown";
import { ChainLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function perShare(value: bigint, m: string) {
  return `${formatFixed(value, 18, 4)} ${m}`;
}

function Figures({ figures }: { figures: VaultFigures }) {
  const m = useMarginSymbol();
  return (
    <>
      <section aria-labelledby="capital-title" className={styles.section}>
        <h2 id="capital-title">Capital</h2>
        <dl className={ui.stats}>
          <Figure label="Backing">
            {formatUsdc(figures.backing)} {m}
          </Figure>
          <Figure label="Creator stake">
            {formatUsdc(figures.creatorStake)} {m}
          </Figure>
          <Figure label="Liquidity">
            {formatUsdc(figures.lpAssets)} {m}
          </Figure>
          <Figure label="Shares issued">{formatShares(figures.totalShares)}</Figure>
          <Figure label="Share value to deposit">
            {perShare(shareValue(figures.navForDeposit, figures.totalShares), m)}
          </Figure>
          <Figure label="Share value to withdraw">
            {perShare(shareValue(figures.navForWithdrawal, figures.totalShares), m)}
          </Figure>
          <Figure label="Free to withdraw now">
            {formatUsdc(figures.freeCapital)} {m}
          </Figure>
        </dl>
        <p className={ui.hint}>
          New shares are priced as if open positions closed at the price worse for traders, and
          shares are redeemed as if they closed at the price better for them, so choosing a moment
          to move in or out does not take value from other providers. Capital still backing the open
          skew cannot leave until positions close.
        </p>
      </section>

      <section aria-labelledby="risk-title" className={styles.section}>
        <h2 id="risk-title">Insurance and claims</h2>
        <dl className={ui.stats}>
          <Figure label="Insurance">
            {formatUsdc(figures.insurance)} {m}
          </Figure>
          <Figure label="Insurance target">
            {formatUsdc(figures.insuranceTarget)} {m}
          </Figure>
          <Figure label="Traders' unrealized profit">
            {formatUsdc(figures.traderClaims)} {m}
          </Figure>
          <Figure label="Winners paid now">{formatFixed(figures.haircutRatio, 16, 2)}%</Figure>
          <Figure label="Earned by the vault">
            {formatUsdc(figures.vaultIncome)} {m}
          </Figure>
          <Figure label="Paid to traders">
            {formatUsdc(figures.vaultPaid)} {m}
          </Figure>
        </dl>
      </section>
    </>
  );
}

function LossOrder() {
  return (
    <section aria-labelledby="loss-title" className={styles.section}>
      <h2 id="loss-title">Who covers a loss, in order</h2>
      <ol className={styles.lossOrder}>
        <li>The losing trader&rsquo;s own margin.</li>
        <li>The market&rsquo;s insurance fund.</li>
        <li>The creator&rsquo;s stake, before any liquidity provider.</li>
        <li>Liquidity providers, in proportion to their shares.</li>
        <li>
          Last, winners are paid less: each payout is scaled by what the vault and insurance hold
          against what winners are owed. &ldquo;Winners paid now&rdquo; above shows that share.
        </li>
      </ol>
    </section>
  );
}

export function VaultDetail({ factory, market }: { factory: Address; market: Address }) {
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.address : undefined;
  const vault = useVault(factory, market, account);
  const usdc = useUsdcAddress(factory);
  const now = useNow(15_000);

  const back = (
    <p>
      <Link href="/vault/">All vaults</Link>
    </p>
  );

  if (vault.isPending) {
    return (
      <div className={styles.page}>
        {back}
        <p className={ui.empty} role="status">
          Reading this vault from <ChainLabel />
          &hellip;
        </p>
      </div>
    );
  }
  if (vault.isError) {
    return (
      <div className={styles.page}>
        {back}
        <div className={ui.empty} role="alert">
          <p>
            <ChainLabel /> did not answer. This vault loads as soon as it does.
          </p>
          <button type="button" className={ui.buttonQuiet} onClick={() => void vault.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (vault.data === null) {
    return (
      <div className={styles.page}>
        {back}
        <h1>Vault</h1>
        <p className={ui.error} role="alert">
          No Okean Perps market was launched at {shortAddress(market)}.
        </p>
      </div>
    );
  }

  const { info, figures } = vault.data;
  const name = info.symbol ?? shortAddress(info.token);
  return (
    <div className={styles.page}>
      {back}
      <header className={styles.head}>
        <h1>{name} vault</h1>
        <p className={styles.pills}>
          <TierPill tier={info.tier} />
          <PriceStatusPill status={figures.priceStatus} />
          {!figures.active && <Pill tone="warn">Replaced</Pill>}
          {figures.windDownOpensAt !== null && <WindDownPill />}
          <span className={`num ${ui.muted}`}>{shortAddress(info.address)}</span>
        </p>
        {!figures.active && (
          <p className={ui.warn}>
            A newer market replaced this one on the same pool. Withdrawals here keep working.
          </p>
        )}
      </header>
      <WindDownPanel market={info} opensAt={figures.windDownOpensAt} account={account} />

      <Figures figures={figures} />

      <section aria-labelledby="mine-title" className={styles.section}>
        <h2 id="mine-title">Your liquidity</h2>
        <p className={ui.hint}>
          A withdrawal is requested first. It can be taken {formatDuration(figures.cooldown)} later
          and stays open for {formatDuration(figures.window)}; after that, request again.
        </p>
        {vault.data.account && account ? (
          <VaultActions
            market={info.address}
            account={account}
            usdc={usdc.data}
            figures={figures}
            mine={vault.data.account}
            now={now}
          />
        ) : (
          <p className={ui.empty}>Connect a wallet to deposit or withdraw liquidity.</p>
        )}
      </section>

      <LossOrder />
      <VaultHistory market={info.address} />
    </div>
  );
}
