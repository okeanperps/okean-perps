"use client";

import { AppLink as Link } from "@/components/AppLink";
import type { Address } from "viem";
import { useUsdcFunds } from "@/hooks/useAccount";
import { useNow } from "@/hooks/useNow";
import { useFaucet, useLauncher } from "@/hooks/useTestTokens";
import { useTransaction, type TxStep } from "@/hooks/useTransaction";
import { useConnection } from "@/hooks/useWallet";
import { formatDuration, formatSize, formatUsdc, formatUtc, shortAddress } from "@/lib/format";
import { approveUsdc, claimTestUsdc, launchTestToken } from "@/lib/tx";
import { PreviewEmpty } from "./PreviewEmpty";
import { TxStatus } from "./TxStatus";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";

/** The official Elysium testnet faucet, for HYPE to pay gas. */
const HYPE_FAUCET = "https://elysium.kinetiq.xyz/testnet-faucet";

function GasNote() {
  return (
    <p className={ui.hint}>
      Every transaction pays gas in HYPE. Get testnet HYPE from the{" "}
      <a href={HYPE_FAUCET} target="_blank" rel="noopener noreferrer">
        Elysium testnet faucet
      </a>
      .
    </p>
  );
}

/** Test USDC from the faucet, and a one-click test token with its pool, ready to launch on. */
export function TestTokensView({
  usdc,
  launcher,
}: {
  usdc: Address | null;
  launcher: Address | null;
}) {
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Test tokens</h1>
        <p className={styles.lede}>
          Everything here is for Elysium testnet only. Test USDC and test tokens have no value.
        </p>
        <GasNote />
      </header>
      <section aria-labelledby="faucet-title" className={styles.section}>
        <h2 id="faucet-title">Test USDC</h2>
        {usdc === null ? (
          <PreviewEmpty>
            The test USDC faucet opens when the testnet deployment goes live. Each address can claim
            once a day, enough to trade, back a vault or launch a test token.
          </PreviewEmpty>
        ) : (
          <Faucet usdc={usdc} />
        )}
      </section>
      <section aria-labelledby="launcher-title" className={styles.section}>
        <h2 id="launcher-title">Launch a test token</h2>
        {launcher === null || usdc === null ? (
          <PreviewEmpty>
            The token launcher opens when the testnet deployment goes live. One click creates a
            fresh test token with a test USDC pool, registered with the market factory, so you can
            launch a market on it once the pool qualifies.
          </PreviewEmpty>
        ) : (
          <Launcher launcher={launcher} usdc={usdc} />
        )}
      </section>
    </div>
  );
}

function Faucet({ usdc }: { usdc: Address }) {
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.address : undefined;
  const faucet = useFaucet(usdc, account);
  const tx = useTransaction();
  const now = useNow(15_000);

  if (!account) {
    return <p className={ui.empty}>Connect a wallet to claim test USDC.</p>;
  }
  if (faucet.isPending) {
    return (
      <p className={ui.hint} role="status">
        Reading the faucet&hellip;
      </p>
    );
  }
  if (faucet.isError) {
    return (
      <div className={ui.empty} role="alert">
        <p>Elysium testnet did not answer. The faucet loads as soon as it does.</p>
        <button type="button" className={ui.buttonQuiet} onClick={() => void faucet.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  const { amount, cooldown, nextClaimAt, balance } = faucet.data;
  const waiting = nextClaimAt > now;
  return (
    <div className={ui.card}>
      <dl className={ui.stats}>
        <div>
          <dt>Per claim</dt>
          <dd>{formatUsdc(amount)} USDC</dd>
        </div>
        <div>
          <dt>Claims</dt>
          <dd>Once every {formatDuration(cooldown)}</dd>
        </div>
        <div>
          <dt>Your balance</dt>
          <dd>{formatUsdc(balance)} USDC</dd>
        </div>
      </dl>
      <p className={ui.status}>
        {waiting
          ? `Your next claim opens at ${formatUtc(nextClaimAt)}, in ${formatDuration(nextClaimAt - now)}.`
          : "You can claim now."}
      </p>
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.button}
          disabled={tx.busy || waiting}
          onClick={() =>
            void tx.run([{ label: "Claim test USDC", send: () => claimTestUsdc(usdc) }])
          }
        >
          Claim {formatUsdc(amount)} USDC
        </button>
      </div>
      <TxStatus state={tx.state} steps={1} doneText="Test USDC claimed." />
    </div>
  );
}

function Launcher({ launcher, usdc }: { launcher: Address; usdc: Address }) {
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.address : undefined;
  const state = useLauncher(launcher, account);
  const funds = useUsdcFunds(usdc, account, launcher);
  const tx = useTransaction();

  if (state.isPending) {
    return (
      <p className={ui.hint} role="status">
        Reading the launcher&hellip;
      </p>
    );
  }
  if (state.isError) {
    return (
      <div className={ui.empty} role="alert">
        <p>Elysium testnet did not answer. The launcher loads as soon as it does.</p>
        <button type="button" className={ui.buttonQuiet} onClick={() => void state.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  const { launchUsdc, supply, count, mine } = state.data;
  const short = funds.data !== undefined && funds.data.balance < launchUsdc;
  const needsApproval = funds.data !== undefined && funds.data.allowance < launchUsdc;
  const steps: TxStep[] = [
    ...(needsApproval
      ? [{ label: "Allow USDC", send: () => approveUsdc(usdc, launcher, launchUsdc) }]
      : []),
    { label: "Launch test token", send: () => launchTestToken(launcher) },
  ];

  return (
    <div className={ui.card}>
      <p>
        One transaction creates a new test token ({formatSize(supply)} supply), opens its test USDC
        pool at about 1 USDC per token with up to {formatUsdc(launchUsdc)} USDC of your test USDC
        locked in it for good, sends you the rest of the tokens, and registers the pool with the
        market factory. {count} launched so far.
      </p>
      {!account ? (
        <p className={ui.empty}>Connect a wallet to launch a test token.</p>
      ) : (
        <>
          {short && (
            <p className={ui.warn}>
              A launch needs up to {formatUsdc(launchUsdc)} test USDC; claim from the faucet first.
            </p>
          )}
          {needsApproval && (
            <p className={ui.hint}>You will first allow the launcher to take up to that amount.</p>
          )}
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              disabled={tx.busy || short}
              onClick={() => void tx.run(steps)}
            >
              Launch a test token
            </button>
          </div>
          <TxStatus
            state={tx.state}
            steps={steps.length}
            doneText="Test token launched. Its pool is registered; continue below."
          />
        </>
      )}
      {mine.length > 0 && (
        <>
          <h3>Your test tokens</h3>
          <ul className={ui.list}>
            {mine.map((l) => (
              <li key={l.index} className={ui.panel}>
                <p>
                  OTT{l.index + 1}{" "}
                  <span className={`num ${ui.muted}`}>{shortAddress(l.token)}</span>
                </p>
                <p>
                  <Link href={`/launch/?pool=${l.pool}`}>Launch a market on its pool</Link>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
