import type { ReactNode } from "react";
import type { Address } from "viem";
import { AppLink as Link } from "@/components/AppLink";
import type { DeploymentsByNetwork } from "@/lib/deployments";
import { DOCS_TERMS as T, percent, span, wholeAmount } from "@/lib/docsTerms";
import {
  DEMO_NETWORK_KEYS,
  HAS_TEST_TOOLS,
  NETWORK_KEYS,
  type NetworkSettings,
} from "@/lib/network";
import { PRIVY_APP_ID } from "@/lib/privy";
import { Stable } from "../Stable";
import { DocsNetworks } from "./DocsAddresses";
import { DocsDemoMarkets } from "./DocsDemoMarkets";
import { DocsQuantum, QUANTUM_NETWORK_KEYS } from "./DocsQuantum";
import { DocsRunes } from "./DocsRunes";
import { DocsTierTable } from "./DocsTierTable";
import { DocsToc } from "./DocsToc";
import styles from "./docs.module.css";

export interface DocsSection {
  id: string;
  title: string;
  body: ReactNode;
}

const tiers = (
  <a href="#tiers" className={styles.tierRef}>
    set by the tier
  </a>
);

/** A whole margin-token amount, named by the token's own symbol. */
function amount(units: bigint) {
  return (
    <>
      {wholeAmount(units)} <Stable />
    </>
  );
}

/**
 * Every section of the docs for `network`, in order. The contents list is built from the same
 * array.
 */
export function docsSections(
  network: NetworkSettings,
  factory: Address | null,
  deployments: DeploymentsByNetwork,
): DocsSection[] {
  const { CHAIN_LABEL, CHAIN_NAME } = network;
  return [
    {
      id: "what",
      title: "What Okean Perps is",
      body: (
        <>
          <p>
            Okean Perps lets anyone trade perpetual futures on tokens that have a <Stable /> pool on{" "}
            {CHAIN_LABEL}. You go long or short with <Stable /> as margin. You never post the token
            you trade.
          </p>
          <p>
            Each market stands alone. It holds its own <Stable />, with its own vault and its own
            insurance. Nothing that happens in one market can touch another.
            {NETWORK_KEYS.length > 1 &&
              " Each network runs its own markets, and nothing moves between networks."}
          </p>
          <p>
            Anyone can launch a market, but only on one of two preset tiers. Nobody chooses their
            own leverage, margin or price limits, and the contracts have no owner who could change
            them.
          </p>
          <p>
            Prices come from a pool&rsquo;s time-weighted average, never its spot price. You can
            close a position and withdraw your free margin at any time, without anyone&rsquo;s
            permission.
          </p>
        </>
      ),
    },
    {
      id: "getting-started",
      title: "Getting started",
      body: (
        <>
          <ol className={styles.steps}>
            <li>
              <strong>A wallet.</strong>{" "}
              {PRIVY_APP_ID
                ? "Connect a wallet you already use, or sign in with email or a social account and get a wallet made for you. Sign-in is run by Privy."
                : "Use a browser wallet. The app finds it through the standard wallet discovery; no account or sign-up is needed."}
            </li>
            <li>
              <strong>The network.</strong> Connect, and the app offers to switch your wallet to{" "}
              {CHAIN_NAME}, adding it if your wallet does not know it yet. Its details are under{" "}
              <a href="#contracts">Networks and contracts</a>.
            </li>
            <li>
              <strong>Gas.</strong> Keep a little {network.GAS_TOKEN.symbol} on {CHAIN_LABEL}: it
              pays for every transaction.
            </li>
            <li>
              <strong>
                <Stable capital />.
              </strong>{" "}
              {HAS_TEST_TOOLS ? (
                <>
                  Claim test USDC on the <Link href="/test-tokens/">Test tokens</Link> page. It has
                  no value.
                </>
              ) : (
                <>
                  Hold <Stable /> on {CHAIN_LABEL}. It is the margin of every market there, as the
                  market factory names it.
                </>
              )}
            </li>
            <li>
              <strong>Margin.</strong> Pick a market on <Link href="/markets/">Markets</Link>,
              deposit <Stable /> into it, then trade. Your wallet first asks you to let that market
              take the amount. Margin sits in that market only.
            </li>
          </ol>
        </>
      ),
    },
    {
      id: "pricing",
      title: "How a market is priced",
      body: (
        <>
          <p>
            <strong>A pinned pool.</strong> Each market is tied to one <Stable /> pool when it
            launches. The market reads only that pool, and every read checks that it is the same
            one.
          </p>
          <p>
            <strong>A {span(T.markWindow)} average.</strong> The mark price is the pool&rsquo;s{" "}
            {span(T.markWindow)} time-weighted average. The spot price is never read, so a single
            large swap barely moves the mark.
          </p>
          <p>
            <strong>Capped steps.</strong> Each accepted update can move the mark only a capped step
            from the last one, {tiers}. No tier&rsquo;s step can be under {percent(T.minMoveCapBps)}{" "}
            or over {percent(T.maxMoveCapBps)}, so the cap can never be switched off. An update is
            accepted at most once every {span(T.minUpdateInterval)}. Trades, margin moves, vault
            deposits and withdrawals, and liquidations each try one first, and anyone can ask for
            one.
          </p>
          <p>
            <strong>An entry band.</strong> Opening or adding to a position needs the mark within{" "}
            {percent(T.entryBandBps)} of the pool&rsquo;s {span(T.entryWindow)} average.
          </p>
          <p>
            <strong>A size limit.</strong> Open interest is capped at a share of what it costs to
            move the pool&rsquo;s price 2%, {tiers}. The cap follows the pool: liquidity pulled out
            lowers it within about {span(T.markWindow)}.
          </p>
          <p>
            <strong>Old prices.</strong> If no update is accepted for {span(T.staleAfter)}, the
            market turns close-only. Closes still go through, but pay no profit until the price is
            fresh again. After {span(T.pauseAfter)}, liquidations pause too.
          </p>
        </>
      ),
    },
    {
      id: "trading",
      title: "Trading",
      body: (
        <>
          <p>
            <strong>Fills.</strong> Every fill is at the worse of two prices for you: the mark and
            the {span(T.entryWindow)} average. A buy fills at the higher one and a sell at the
            lower. You set a limit, and a fill worse than it fails with nothing changed. The
            smallest position is {amount(T.minPositionNotional)}.
          </p>
          <p>
            <strong>Fees.</strong> Every open and close pays a trading fee of{" "}
            {percent(T.tradingFeeBps)} of the size traded, at the fill price.{" "}
            {percent(T.feeSplitBps.vault)} goes to the vault, {percent(T.feeSplitBps.insurance)} to
            insurance, {percent(T.feeSplitBps.treasury)} to the protocol treasury and{" "}
            {percent(T.feeSplitBps.creator)} to the market&rsquo;s creator. Once insurance holds{" "}
            {percent(T.insuranceTargetBps)} of the open interest, its share goes to the vault.
          </p>
          <p>
            <strong>Skew fee.</strong> The skew is the gap between long and short size. A trade that
            widens it pays a skew fee as well; one that narrows it pays none. The fee grows as the
            skew nears its cap, up to a top rate {tiers}, and all of it goes to the vault.
          </p>
          <p>
            <strong>Caps.</strong> The skew cap is a share of the vault&rsquo;s capital, {tiers}. No
            trade may widen the skew past it, or push either side or the skew past the open-interest
            cap.
          </p>
          <p>
            <strong>Funding.</strong> The crowded side pays funding every second. The thin side
            receives it at the same rate per token, and the vault keeps the rest. The rate grows
            with the skew, up to an hourly maximum {tiers} when the skew reaches its cap. It settles
            whenever your position is touched, so no keeper is needed.
          </p>
          <p>
            <strong>Leverage.</strong> The thin side, or anyone in an empty book, can use the
            tier&rsquo;s full leverage. On the crowded side, the most leverage steps down in a
            straight line as the skew grows, to 1x when the skew reaches its cap. This applies when
            you open or add, and to how much margin you can withdraw.
          </p>
          <p>
            <strong>Who can trade.</strong> A market&rsquo;s creator and its liquidity providers can
            never trade in it. Closing and reducing stay open at all times, even outside the entry
            band and during a wind-down. A reduce must leave at least{" "}
            {amount(T.minPositionNotional)}; below that, close in full.
          </p>
        </>
      ),
    },
    {
      id: "liquidations",
      title: "Liquidations",
      body: (
        <>
          <p>
            Your equity is your margin plus your profit or loss at the mark. The maintenance margin
            is a share of your position&rsquo;s value at the mark, {tiers}. When your equity falls
            below it, anyone can liquidate your position.
          </p>
          <p>
            <strong>Partial first.</strong> A liquidation cuts the position back until what is left
            holds the liquidation target, {tiers}. It closes in full only when a cut cannot get
            there, or would leave less than {amount(T.minPositionNotional)}. The cut fills at your
            own close price.
          </p>
          <p>
            <strong>The fee.</strong> It costs {percent(T.liquidation.feeBps)} of the closed size at
            the mark, from your margin. Half goes to whoever liquidates, up to{" "}
            {amount(T.liquidation.bountyCap)}, and the rest to insurance.
          </p>
          <p>
            <strong>Underwater accounts.</strong> If no margin is left to pay the fee, insurance
            pays the liquidator instead: the fee that was due, at most{" "}
            {amount(T.liquidation.underwaterBounty)}, when insurance holds that much.
          </p>
          <p>
            Liquidations use the mark, never a single fill, and they pause when the price is{" "}
            {span(T.pauseAfter)} old.
          </p>
        </>
      ),
    },
    {
      id: "losses",
      title: "Where losses go",
      body: (
        <>
          <p>
            A losing trade pays the vault from the trader&rsquo;s margin. A loss bigger than the
            margin leaves bad debt, which falls in this order:
          </p>
          <ol className={styles.steps}>
            <li>
              <strong>The trader&rsquo;s margin</strong>, down to zero. Margin never goes below
              zero.
            </li>
            <li>
              <strong>The market&rsquo;s insurance</strong>, which pays the vault what the trader
              could not.
            </li>
            <li>
              <strong>The creator&rsquo;s stake.</strong> It covers liquidity&rsquo;s share before
              liquidity bears any of it.
            </li>
            <li>
              <strong>Vault liquidity</strong>, once the stake is gone.
            </li>
            <li>
              <strong>A haircut on winners.</strong> Profits are paid from the stake, then
              liquidity, then insurance. If traders are owed more than those three hold, each profit
              is paid in proportion: that capital divided by what traders are owed. The market shows
              this ratio at all times.
            </li>
          </ol>
        </>
      ),
    },
    {
      id: "vaults",
      title: "Vaults",
      body: (
        <>
          <p>
            Each market&rsquo;s vault is the other side of every trade. It holds the creator&rsquo;s
            stake and liquidity from anyone who adds it. It earns fees, funding and traders&rsquo;
            losses, shared between stake and liquidity by size, and it pays traders&rsquo; profits,
            stake first.
          </p>
          <p>
            <strong>Shares.</strong> Adding <Stable /> gives you shares, which cannot be
            transferred. The first deposit gets one share per <Stable />; later ones get shares at
            the vault&rsquo;s value. A deposit counts traders&rsquo; open profits and losses, and a
            withdrawal counts only their profits. Deposits need a live price. A trader with margin
            or a position in a market cannot add liquidity to it.
          </p>
          <p>
            <strong>Cooldown and window.</strong> To withdraw, request it first. After{" "}
            {span(T.withdrawalCooldown)} you have {span(T.withdrawalWindow)} to take it. After that
            the request expires and you make a new one.
          </p>
          <p>
            <strong>Free capital.</strong> A withdrawal pays at most what the vault holds beyond
            what the current skew needs. If it pays only part, the rest of your request stays open
            in the same window.
          </p>
          <p>
            <strong>Write-off.</strong> If liquidity falls to zero while shares remain, those shares
            are worth nothing. The next deposit writes them off: they then read as zero, any request
            for them is dropped, and that deposit gets one share per <Stable />.
          </p>
          <p>
            The creator&rsquo;s stake is withdrawn the same way, with a request, the cooldown and
            the window, but only while the market has no open interest.
          </p>
        </>
      ),
    },
    {
      id: "launching",
      title: "Launching a market",
      body: (
        <>
          <ol className={styles.steps}>
            <li>
              <strong>Register the pool.</strong> Anyone can, once per pool. It must be a pool from{" "}
              {network.DEX_LABEL}, with <Stable /> on one side, a token of at most 18 decimals on
              the other, and a tick spacing of at least {T.minTickSpacing}. You can also pay for the
              pool to keep more price history.
            </li>
            <li>
              <strong>The watch period.</strong> The factory watches the pool from registration for
              the tier&rsquo;s pool age. A pool does not record when it was created, so the watch
              starts at registration.
            </li>
            <li>
              <strong>The depth rule.</strong> The pool must answer for a {span(T.historyWindow)}{" "}
              average, and moving its price 2%, up or down, whichever is cheaper, must cost at least
              the tier&rsquo;s minimum. Depth is time-weighted over both the last{" "}
              {span(T.historyWindow)} and the whole watch, taking the lower, so liquidity added just
              before launch barely counts.
            </li>
            <li>
              <strong>The stake.</strong> In the same transaction you stake at least the
              tier&rsquo;s minimum in <Stable /> and become the creator. The market starts with its
              pool pinned and an open-interest cap set from the pool&rsquo;s depth.
            </li>
          </ol>
          <p>
            Each pool has one market. It can be replaced only once it is inactive: its stake below
            the tier&rsquo;s minimum and no open interest. New positions need the stake at or above
            that minimum. The creator earns {percent(T.feeSplitBps.creator)} of trading fees.
          </p>
          <p>
            <Link href="/launch/">Launch a market</Link>
          </p>
        </>
      ),
    },
    {
      id: "tiers",
      title: "The two tiers",
      body: (
        <>
          <p>
            Every market uses one of two preset tiers. Guarded suits younger, shallower pools.
            Standard needs an older, deeper pool and allows more. The numbers below are read from
            the market factory&rsquo;s <code>tierParams</code> on {CHAIN_LABEL}.
          </p>
          <DocsTierTable factory={factory} />
        </>
      ),
    },
    {
      id: "wind-down",
      title: "Wind-down",
      body: (
        <>
          <p>
            A market&rsquo;s creator can start a wind-down. It cannot be undone. From then on the
            market is close-only: no new positions, no adding to positions and no new liquidity.
            Closing, reducing, withdrawals and liquidations carry on as before.
          </p>
          <p>
            From {span(T.windDownPeriod)} after the start, anyone can call <code>closeExpired</code>{" "}
            for any account that still has a position. It closes the position as its holder&rsquo;s
            own close would, at any fill, with no trading or skew fee. The caller is paid nothing.
          </p>
          <p>
            The market&rsquo;s own page on Markets and its vault page count down to that moment,
            then offer to close what is left.
          </p>
        </>
      ),
    },
    {
      id: "contracts",
      title: "Networks and contracts",
      body: <DocsNetworks deployments={deployments} />,
    },
    ...(DEMO_NETWORK_KEYS.length > 0
      ? [
          {
            id: "demo-markets",
            title: "Demo markets",
            body: <DocsDemoMarkets deployments={deployments} />,
          },
        ]
      : []),
    { id: "runes", title: "Runes launches", body: <DocsRunes /> },
    ...(QUANTUM_NETWORK_KEYS.length > 0
      ? [
          {
            id: "quantum-accounts",
            title: "Quantum accounts",
            body: <DocsQuantum deployments={deployments} />,
          },
        ]
      : []),
    {
      id: "risks",
      title: "Risks",
      body: (
        <>
          <p>
            <strong>Smart contract bugs.</strong> The contracts may contain bugs. A bug could lose
            some or all of the <Stable /> held in a market.
          </p>
          <p>
            <strong>Losing all your margin.</strong> Leveraged trading can lose all the margin you
            deposit, and quickly. Leverage multiplies losses, and a liquidation fee comes out of the
            same margin. A trader cannot lose more than the margin held in that market: what a loss
            leaves unpaid becomes bad debt for insurance and the vault. Liquidity providers and
            creators can lose all they put in, and winners can be paid only part of their profit
            under a haircut.
          </p>
          <p>
            <strong>Thin pools.</strong> A market is only as sound as its pool. A thin pool can be
            pushed. The averages, the step cap and the open-interest cap make that costly, not
            impossible. The mark trails the pool on purpose, so after a sharp move it can sit well
            away from the live price. If updates stop, the market turns close-only and closes pay no
            profit.
          </p>
          {HAS_TEST_TOOLS && (
            <p>
              <strong>Testnet.</strong> This is {CHAIN_LABEL}. Test USDC and test tokens have no
              value.
            </p>
          )}
        </>
      ),
    },
  ];
}

/**
 * The docs for `network`: its chain, its stablecoin and its factory's tiers. The networks section
 * lists every network the site serves, from `deployments`.
 */
export function DocsView({
  network,
  factory,
  deployments,
}: {
  network: NetworkSettings;
  factory: Address | null;
  deployments: DeploymentsByNetwork;
}) {
  const sections = docsSections(network, factory, deployments);
  return (
    <div className={styles.layout}>
      <DocsToc sections={sections.map(({ id, title }) => ({ id, title }))}>
        {/* The guides on their own pages, after this page's sections. A plain link rendered here
            on the server, so the contents need no extra code in the browser. */}
        <li>
          <a href="/docs/python/" className={styles.tocLink}>
            Using Okean Perps from Python
          </a>
        </li>
      </DocsToc>
      <article className={styles.article} aria-labelledby="docs-title">
        <header className={styles.intro}>
          <h1 id="docs-title">Docs</h1>
          <p>
            How Okean Perps works, from pricing to wind-down, in the contracts&rsquo; own terms.
          </p>
        </header>
        {sections.map((section) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`${section.id}-title`}
            className={styles.section}
          >
            <h2 id={`${section.id}-title`}>{section.title}</h2>
            {section.body}
          </section>
        ))}
      </article>
    </div>
  );
}
