"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { useAccountState, useUsdcAddress } from "@/hooks/useAccount";
import { useNow } from "@/hooks/useNow";
import { useConnection } from "@/hooks/useWallet";
import { shortAddress } from "@/lib/format";
import { AccountPicker } from "./AccountPicker";
import { HistoryList } from "./HistoryList";
import { LiquidityList } from "./LiquidityList";
import { Pill } from "./Pill";
import { PreviewEmpty } from "./PreviewEmpty";
import { PositionCard } from "./PositionCard";
import styles from "./PortfolioView.module.css";
import ui from "./ui.module.css";
import { ChainLabel, DeploymentLabel } from "@/components/NetworkName";

export function PortfolioView({ factory }: { factory: Address | null }) {
  if (factory === null) {
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <h1>Portfolio</h1>
        </header>
        <section aria-labelledby="positions-title" className={styles.section}>
          <h2 id="positions-title">Positions and margin</h2>
          <PreviewEmpty>
            Positions and margin show here once <DeploymentLabel /> goes live. Each one will have
            close, add margin and withdraw margin, read straight from the chain.
          </PreviewEmpty>
        </section>
        <section aria-labelledby="vaults-title" className={styles.section}>
          <h2 id="vaults-title">Vault shares</h2>
          <PreviewEmpty>Vault shares show here once there are markets to back.</PreviewEmpty>
        </section>
        <section aria-labelledby="history-title" className={styles.section}>
          <h2 id="history-title">History</h2>
          <PreviewEmpty>
            Trades, funding, liquidations and transfers are listed here once markets are live.
          </PreviewEmpty>
        </section>
      </div>
    );
  }
  return <LivePortfolio factory={factory} />;
}

function LivePortfolio({ factory }: { factory: Address }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const connection = useConnection();
  const now = useNow(15_000);

  const param = params.get("account");
  const paramValid = param !== null && isAddress(param, { strict: false });
  const connected = connection.status === "connected" ? connection.address : undefined;
  const viewed: Address | undefined = paramValid ? getAddress(param) : connected;
  const own = connected !== undefined && viewed !== undefined && connected === viewed;

  const account = useAccountState(factory, viewed);
  const usdc = useUsdcAddress(factory);
  const symbols = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of [...(account.data?.positions ?? []), ...(account.data?.liquidity ?? [])]) {
      if (item.market.symbol) map.set(item.market.address.toLowerCase(), item.market.symbol);
    }
    return map;
  }, [account.data]);

  const view = (address: string) => router.push(`${pathname}?account=${getAddress(address)}`);

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Portfolio</h1>
        {viewed && (
          <p className={styles.account}>
            <span className="num">{shortAddress(viewed)}</span>
            {own ? <Pill tone="accent">Your wallet</Pill> : <Pill>Read only</Pill>}
            {paramValid && connected && !own && (
              <button
                type="button"
                className={ui.buttonQuiet}
                onClick={() => router.push(pathname)}
              >
                Back to my account
              </button>
            )}
          </p>
        )}
      </header>

      {param !== null && !paramValid && (
        <p className={ui.error} role="alert">
          The address in this link is not valid.
        </p>
      )}

      {!viewed ? (
        <div className={ui.empty}>
          <p>Connect a wallet to see your positions, margin and vault shares.</p>
        </div>
      ) : (
        <>
          <section aria-labelledby="positions-title" className={styles.section}>
            <h2 id="positions-title">Positions and margin</h2>
            {account.isPending ? (
              <p className={ui.empty} role="status">
                Reading this account from <ChainLabel />
                &hellip;
              </p>
            ) : account.isError && !account.data ? (
              <div className={ui.empty} role="alert">
                <p>
                  <ChainLabel /> did not answer. This list loads as soon as it does.
                </p>
                <button
                  type="button"
                  className={ui.buttonQuiet}
                  onClick={() => void account.refetch()}
                >
                  Try again
                </button>
              </div>
            ) : account.data.positions.length === 0 ? (
              <p className={ui.empty}>No open positions and no margin in any market.</p>
            ) : (
              <ul className={ui.list}>
                {account.data.positions.map((position) => (
                  <PositionCard
                    key={position.market.address}
                    position={position}
                    account={viewed}
                    canAct={own}
                    usdc={usdc.data}
                  />
                ))}
              </ul>
            )}
            {account.data && account.data.unreadable.length > 0 && (
              <p className={ui.hint}>
                {account.data.unreadable.length === 1
                  ? "One market could not be read just now; it shows again on the next refresh."
                  : `${account.data.unreadable.length} markets could not be read just now; they show again on the next refresh.`}
              </p>
            )}
          </section>

          {account.data && account.data.liquidity.length > 0 && (
            <section aria-labelledby="vaults-title" className={styles.section}>
              <h2 id="vaults-title">Vault shares</h2>
              <LiquidityList liquidity={account.data.liquidity} now={now} />
            </section>
          )}

          <section aria-labelledby="history-title" className={styles.section}>
            <h2 id="history-title">History</h2>
            <HistoryList account={viewed} symbols={symbols} />
          </section>
        </>
      )}

      <section aria-label="Look up an address" className={styles.section}>
        <AccountPicker onView={view} />
      </section>
    </div>
  );
}
