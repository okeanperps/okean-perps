"use client";

import { AppLink as Link } from "@/components/AppLink";
import { useSearchParams } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { useUsdcAddress } from "@/hooks/useAccount";
import { useChainMarkets } from "@/hooks/useMarkets";
import { useNow } from "@/hooks/useNow";
import { useTradeAccount, useTradeMarket } from "@/hooks/useTrade";
import { useMarketAllowed, useTradingThrough, useWalletQuantumAccount } from "@/hooks/useQuantum";
import { useConnection } from "@/hooks/useWallet";
import { formatPrice, shortAddress } from "@/lib/format";
import { LaunchablePoolsSlot } from "./LaunchablePoolsSlot";
import { MarketStats } from "./MarketStats";
import { PriceStatusPill, TierPill } from "./MarketPills";
import { OrderPanel } from "./OrderPanel";
import { Pill } from "./Pill";
import { PositionCard } from "./PositionCard";
import { PreviewEmpty } from "./PreviewEmpty";
import { PriceChart } from "./PriceChart";
import { RecentTrades } from "./RecentTrades";
import styles from "./TradeView.module.css";
import ui from "./ui.module.css";
import { WindDownPanel, WindDownPill } from "./WindDown";
import { ChainLabel, DeploymentLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import type { MarketRow } from "@/lib/markets";
import { DEMO_NETWORK_KEYS, demoLink } from "@/lib/network";
import { DemoMarkets } from "./DemoMarkets";
import { AllowMarket, TradeFrom } from "./TradeFrom";
import { ActivityStrip } from "./ActivityStrip";
import { useActivitySources } from "@/hooks/activitySources";
import { MarketEarningsCard } from "./EarningsCard";

/**
 * The markets page: one market to trade with `?market=`, or the list to pick from without it. A preview build has
 * no market to read, so it renders without the link and is complete in the static page.
 */
export function TradeView({ factory }: { factory: Address | null }) {
  if (factory === null) return <TradePreview />;
  return <TradeFromLink factory={factory} />;
}

/** Shown while the browser reads the link: the page's own heading, so nothing moves after. */
export function TradeLoading() {
  return (
    <div className={`${styles.page} ${styles.tall}`}>
      <header className={styles.head}>
        <h1>Markets</h1>
      </header>
      <p className={ui.empty} role="status">
        Loading the market&hellip;
      </p>
    </div>
  );
}

function TradeFromLink({ factory }: { factory: Address }) {
  const param = useSearchParams().get("market");
  if (param === null) return <MarketPicker factory={factory} />;
  if (!isAddress(param, { strict: false })) {
    return (
      <div className={styles.page}>
        <h1>Markets</h1>
        <p className={ui.error} role="alert">
          The market address in this link is not valid.
        </p>
      </div>
    );
  }
  return <TradeMarketView factory={factory} market={getAddress(param)} />;
}

function TradePreview() {
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Markets</h1>
      </header>
      <div className={styles.layout}>
        <div className={styles.main}>
          <section aria-labelledby="chart-title" className={styles.panel}>
            <h2 id="chart-title">Price</h2>
            <PreviewEmpty>
              Prices appear here when markets open on <DeploymentLabel />. Each one is time-averaged
              from the market&rsquo;s own pool and capped per update.
            </PreviewEmpty>
          </section>
          <section aria-labelledby="trades-title" className={styles.panel}>
            <h2 id="trades-title">Latest trades</h2>
            <PreviewEmpty>Trades are listed here once markets are live.</PreviewEmpty>
          </section>
        </div>
        <div className={styles.side}>
          <section aria-labelledby="order-title" className={styles.panel}>
            <h2 id="order-title">Order</h2>
            <PreviewEmpty>
              Orders open when <DeploymentLabel /> goes live. You choose long or short, a size and
              leverage up to the market&rsquo;s live limit, and see the fill, fees and liquidation
              price before you sign.
            </PreviewEmpty>
          </section>
          <section aria-labelledby="position-title" className={styles.panel}>
            <h2 id="position-title">Your position</h2>
            <PreviewEmpty>Your position and margin in a market show here.</PreviewEmpty>
          </section>
        </div>
      </div>
    </div>
  );
}

/** The live markets to pick from, each a link to its trade page. */
function MarketCards({ live }: { live: MarketRow[] }) {
  const network = useNetwork().KEY;
  return (
    <ul className={styles.picker}>
      {live.map(
        (m) =>
          m.ok && (
            <li key={m.address}>
              <Link
                href={demoLink(`/markets/?market=${m.address}`, network)}
                className={styles.pick}
              >
                <span className={styles.pickName}>{m.symbol ?? shortAddress(m.token)}</span>
                <span className="num">{formatPrice(m.price)}</span>
                <TierPill tier={m.tier} />
                {m.priceStatus !== "live" && <PriceStatusPill status={m.priceStatus} />}
                {m.windDownOpensAt !== null && <WindDownPill />}
              </Link>
            </li>
          ),
      )}
    </ul>
  );
}

function MarketPicker({ factory }: { factory: Address }) {
  const stable = useMarginSymbol();
  const network = useNetwork();
  const markets = useChainMarkets(factory);
  // Without its own indexer, the network shows the demo networks' activity, with their markets.
  const demoActivity = useActivitySources().demo;
  const live = (markets.data ?? []).filter((m) => m.ok && m.active);
  const failed = markets.isError && (
    <div className={ui.empty} role="alert">
      <p>
        <ChainLabel /> did not answer. The list loads as soon as it does.
      </p>
      <button type="button" className={ui.buttonQuiet} onClick={() => void markets.refetch()}>
        Try again
      </button>
    </div>
  );

  // A build with demo markets lists them under their own heading. The network's own markets get
  // a section above them once one exists; until then there is no empty box.
  if (DEMO_NETWORK_KEYS.length > 0) {
    return (
      <div className={`${styles.page} ${styles.tall}`}>
        <header className={styles.head}>
          <h1>Markets</h1>
          <p className={ui.hint}>Pick a market to trade.</p>
        </header>
        {!demoActivity && <ActivityStrip place="markets" />}
        {!network.IS_DEMO &&
          (markets.isError && !markets.data
            ? failed
            : live.length > 0 && (
                <section aria-labelledby="live-markets-title" className={ui.section}>
                  <h2 id="live-markets-title">
                    Markets on <ChainLabel />
                  </h2>
                  <MarketCards live={live} />
                </section>
              ))}
        <DemoMarkets activity={demoActivity && <ActivityStrip place="markets" />} />
        {!network.IS_DEMO && (
          <LaunchablePoolsSlot factory={factory} liveMarkets={markets.data && live.length} />
        )}
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${styles.tall}`}>
      <header className={styles.head}>
        <h1>Markets</h1>
        <p className={ui.hint}>Pick a market to trade.</p>
      </header>
      <ActivityStrip place="markets" />
      {markets.isPending ? (
        <p className={ui.empty} role="status">
          Reading markets from <ChainLabel />
          &hellip;
        </p>
      ) : markets.isError ? (
        failed
      ) : live.length === 0 ? (
        <div className={ui.empty}>
          <p>
            No markets yet. <Link href="/launch/">Launch one</Link> on a token with a {stable} pool.
          </p>
        </div>
      ) : (
        <MarketCards live={live} />
      )}
      <LaunchablePoolsSlot factory={factory} liveMarkets={markets.data && live.length} />
    </div>
  );
}

function TradeMarketView({ factory, market }: { factory: Address; market: Address }) {
  const connection = useConnection();
  const wallet = connection.status === "connected" ? connection.address : undefined;
  // On a test network the wallet may trade through its quantum account instead.
  const quantum = useWalletQuantumAccount(useNetwork().IS_TESTNET ? wallet : undefined);
  const through = useTradingThrough();
  const onAccount = wallet !== undefined && through !== null && through === quantum;
  const account = onAccount ? through : wallet;
  // The everyday key trades only markets the account allows; until then the step to allow it
  // takes the order form's place.
  const allowed = useMarketAllowed(onAccount ? through : null, market);
  const needsAllow = onAccount && allowed.data === false;
  const state = useTradeMarket(factory, market);
  const mine = useTradeAccount(state.data, account);
  const usdc = useUsdcAddress(factory);
  const now = useNow(5_000);
  const network = useNetwork();

  const back = (
    <p>
      <Link href="/markets/">All markets</Link>
    </p>
  );
  if (state.isPending) {
    return (
      <div className={styles.page}>
        {back}
        <p className={ui.empty} role="status">
          Reading this market from <ChainLabel />
          &hellip;
        </p>
      </div>
    );
  }
  if (state.isError) {
    return (
      <div className={styles.page}>
        {back}
        <div className={ui.empty} role="alert">
          <p>
            <ChainLabel /> did not answer. This market loads as soon as it does.
          </p>
          <button type="button" className={ui.buttonQuiet} onClick={() => void state.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (state.data === null) {
    return (
      <div className={styles.page}>
        {back}
        <h1>Markets</h1>
        <p className={ui.error} role="alert">
          No Okean Perps market was launched at {shortAddress(market)}.
        </p>
      </div>
    );
  }

  const m = state.data;
  const name = m.info.symbol ?? shortAddress(m.info.token);
  const position = mine.data?.position ?? null;
  return (
    <div className={styles.page}>
      {back}
      <header className={styles.head}>
        <h1>{name} perpetual</h1>
        <p className={styles.pills}>
          {network.IS_DEMO && <Pill tone="accent">Demo</Pill>}
          <TierPill tier={m.info.tier} />
          <PriceStatusPill status={m.priceStatus} />
          {!m.active && <Pill tone="warn">Replaced</Pill>}
          {m.windDownOpensAt !== null && <WindDownPill />}
          <Link href={demoLink(`/vault/?market=${m.info.address}`, network.KEY)}>Vault</Link>
        </p>
        {network.IS_DEMO && (
          <p className={ui.hint}>
            A demo market on {network.FAMILY}: trade with free test tokens. No real funds.
          </p>
        )}
        {!m.active && (
          <p className={ui.warn}>
            A newer market replaced this one on the same pool. Closing and withdrawing here keep
            working.
          </p>
        )}
      </header>
      <WindDownPanel market={m.info} opensAt={m.windDownOpensAt} account={account} />

      <div className={styles.layout}>
        <div className={styles.main}>
          <PriceChart market={m.info.address} adapter={m.info.adapter} />
          <section aria-labelledby="stats-title" className={styles.panel}>
            <h2 id="stats-title">Market</h2>
            <MarketStats market={m} now={now} />
          </section>
          <RecentTrades market={m.info.address} />
          <MarketEarningsCard market={m.info.address} />
        </div>
        <div className={styles.side}>
          <TradeFrom quantum={quantum} />
          {needsAllow && through !== null && <AllowMarket account={through} market={market} />}
          {!needsAllow && (
            <OrderPanel
              market={m}
              account={account}
              position={position}
              backer={mine.data?.backer ?? false}
              usdc={usdc.data}
            />
          )}
          <section aria-labelledby="position-title" className={styles.panel}>
            <h2 id="position-title">Your position</h2>
            {!account ? (
              <p className={ui.empty}>Connect a wallet to trade and see your position.</p>
            ) : mine.isPending ? (
              <p className={ui.hint} role="status">
                Reading your position&hellip;
              </p>
            ) : position === null ? (
              <p className={ui.empty}>No position or margin in this market.</p>
            ) : (
              <ul className={ui.list}>
                <PositionCard
                  position={position}
                  account={account}
                  canAct
                  usdc={usdc.data}
                  linkToTrade={false}
                />
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
