"use client";

import { AppLink as Link } from "@/components/AppLink";
import type { Address } from "viem";
import { useVaults } from "@/hooks/useVault";
import { formatFixed, formatUsdc, shortAddress } from "@/lib/format";
import { shareValue } from "@/lib/vault";
import { PriceStatusPill, TierPill } from "./MarketPills";
import { WindDownPill } from "./WindDown";
import { Pill } from "./Pill";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { CHAIN_LABEL } from "@/lib/network";

export function VaultList({ factory }: { factory: Address }) {
  const vaults = useVaults(factory);

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Vaults</h1>
        <p className={styles.lede}>
          Each market has its own vault. Its creator&rsquo;s stake and its liquidity providers take
          the other side of traders&rsquo; positions, and earn part of every trading fee.
        </p>
      </header>

      {vaults.isPending ? (
        <p className={ui.empty} role="status">
          Reading vaults from {CHAIN_LABEL}&hellip;
        </p>
      ) : vaults.isError ? (
        <div className={ui.empty} role="alert">
          <p>{CHAIN_LABEL} did not answer. This list loads as soon as it does.</p>
          <button type="button" className={ui.buttonQuiet} onClick={() => void vaults.refetch()}>
            Try again
          </button>
        </div>
      ) : vaults.data.length === 0 ? (
        <p className={ui.empty}>No markets have been launched yet, so there are no vaults.</p>
      ) : (
        <div className={ui.historyWrap}>
          <table className={ui.history}>
            <caption className={ui.visuallyHidden}>
              Vaults on {CHAIN_LABEL}, amounts in USDC
            </caption>
            <thead>
              <tr>
                <th scope="col">Vault</th>
                <th scope="col">Backing</th>
                <th scope="col">Liquidity</th>
                <th scope="col">Share value</th>
                <th scope="col">Free to withdraw</th>
                <th scope="col">Insurance</th>
              </tr>
            </thead>
            <tbody>
              {vaults.data.map((row) => {
                if (!row.ok) {
                  return (
                    <tr key={row.address}>
                      <th scope="row">
                        <span className="num">{shortAddress(row.address)}</span>
                      </th>
                      <td colSpan={5} className={ui.muted}>
                        Could not be read just now; it shows again on the next refresh.
                      </td>
                    </tr>
                  );
                }
                const { info, figures } = row;
                const name = info.symbol ?? shortAddress(info.token);
                return (
                  <tr key={info.address}>
                    <th scope="row">
                      <span className={styles.vaultName}>
                        <Link href={`/vault/?market=${info.address}`}>{name} vault</Link>
                        <TierPill tier={info.tier} />
                        {figures.priceStatus !== "live" && (
                          <PriceStatusPill status={figures.priceStatus} />
                        )}
                        {!figures.active && <Pill>Replaced</Pill>}
                        {figures.windDownOpensAt !== null && <WindDownPill />}
                      </span>
                    </th>
                    <td className="num">{formatUsdc(figures.backing)}</td>
                    <td className="num">{formatUsdc(figures.lpAssets)}</td>
                    <td className="num">
                      {formatFixed(
                        shareValue(figures.navForWithdrawal, figures.totalShares),
                        18,
                        4,
                      )}
                    </td>
                    <td className="num">{formatUsdc(figures.freeCapital)}</td>
                    <td className="num">{formatUsdc(figures.insurance)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
