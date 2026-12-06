"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useId, useState } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { useUsdcAddress } from "@/hooks/useAccount";
import { useLauncherCardinality, useRegisteredToken, useTokenPools } from "@/hooks/useLaunch";
import { useNow } from "@/hooks/useNow";
import { useTierParams } from "@/hooks/useTrade";
import { useConnection } from "@/hooks/useWallet";
import { shortAddress } from "@/lib/format";
import { PoolCard } from "./PoolCard";
import { PreviewEmpty } from "./PreviewEmpty";
import { TierTable } from "./TierTable";
import styles from "./VaultView.module.css";
import ui from "./ui.module.css";
import { ChainLabel, DeploymentLabel } from "@/components/NetworkName";
import { useMarginSymbol } from "@/hooks/useMarginToken";

const steps = (stable: string) => [
  `Find the token's ${stable} pool.`,
  "Register the pool, so the factory starts watching it.",
  "Wait out the tier's watch period while the pool builds price history.",
  "Pick a tier the pool qualifies for and stake the tier's minimum to launch.",
];

/**
 * Launch a market: find a token's margin-token pool, register it, wait for a tier to qualify, then
 * launch with the creator stake. `?token=` or `?pool=` in the link picks the token.
 */
export function LaunchView({
  factory,
  launcher,
}: {
  factory: Address | null;
  launcher: Address | null;
}) {
  const m = useMarginSymbol();
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Launch a market</h1>
        <p className={styles.lede}>
          Anyone can launch a perpetual market for a token with a {m} pool on <ChainLabel />. The
          launch takes four steps:
        </p>
        <ol className={styles.lossOrder}>
          {steps(m).map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </header>
      {factory === null ? (
        <section aria-labelledby="token-title" className={styles.section}>
          <h2 id="token-title">Token</h2>
          <PreviewEmpty>
            Launching opens when <DeploymentLabel /> goes live. You will paste a token address here
            and see its {m} pools, each with the step it is at.
          </PreviewEmpty>
        </section>
      ) : (
        // The token to show comes from the link, which a static page reads in the browser; the
        // rest of the page is prerendered.
        <Suspense
          fallback={
            <section aria-labelledby="token-title" className={styles.section}>
              <h2 id="token-title">Token</h2>
              <p className={ui.hint} role="status">
                Loading&hellip;
              </p>
            </section>
          }
        >
          <LiveLaunch factory={factory} launcher={launcher} />
        </Suspense>
      )}
      <TierTable factory={factory} />
    </div>
  );
}

function LiveLaunch({ factory, launcher }: { factory: Address; launcher: Address | null }) {
  const m = useMarginSymbol();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const inputId = useId();
  const tokenParam = params.get("token");
  const poolParam = params.get("pool");
  const pool =
    poolParam && isAddress(poolParam, { strict: false }) ? getAddress(poolParam) : undefined;
  const fromPool = useRegisteredToken(factory, pool);
  const token =
    tokenParam && isAddress(tokenParam, { strict: false })
      ? getAddress(tokenParam)
      : (fromPool.data ?? undefined);

  const [text, setText] = useState(token ?? "");
  const [error, setError] = useState<string | null>(null);
  const found = useTokenPools(factory, token);
  const tiers = useTierParams(factory);
  const usdc = useUsdcAddress(factory);
  const cardinality = useLauncherCardinality(launcher);
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.address : undefined;
  const now = useNow(15_000);

  const badLink =
    (tokenParam !== null && !isAddress(tokenParam, { strict: false })) ||
    (poolParam !== null && (!pool || fromPool.data === null));

  return (
    <section aria-labelledby="token-title" className={styles.section}>
      <h2 id="token-title">Token</h2>
      <form
        className={ui.inlineForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const value = text.trim();
          if (!isAddress(value, { strict: false })) {
            setError("Enter a token address: 0x followed by 40 hexadecimal characters.");
            return;
          }
          setError(null);
          router.push(`${pathname}?token=${getAddress(value)}`);
        }}
      >
        <label htmlFor={inputId}>Token address</label>
        <div className={ui.inputRow}>
          <input
            id={inputId}
            className={ui.input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error !== null}
          />
          <button type="submit" className={ui.button}>
            Find pools
          </button>
        </div>
        {error && (
          <p role="alert" className={ui.error}>
            {error}
          </p>
        )}
      </form>

      {badLink && (
        <p className={ui.error} role="alert">
          The token or pool in this link is not valid, or the pool is not registered.
        </p>
      )}

      {token &&
        (found.isPending ? (
          <p className={ui.hint} role="status">
            Looking for {m} pools of {shortAddress(token)}&hellip;
          </p>
        ) : found.isError ? (
          <div className={ui.empty} role="alert">
            <p>
              <ChainLabel /> did not answer. The pools load as soon as it does.
            </p>
            <button type="button" className={ui.buttonQuiet} onClick={() => void found.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <>
            <p>
              <strong>{found.data.info.symbol ?? shortAddress(token)}</strong>{" "}
              <span className={`num ${ui.muted}`}>{shortAddress(token)}</span>
              {found.data.info.decimals !== null && found.data.info.decimals > 18 && (
                <span className={ui.warn}>
                  {" "}
                  This token has {found.data.info.decimals} decimals; markets support at most 18.
                </span>
              )}
            </p>
            {found.data.pools.length === 0 ? (
              <p className={ui.empty}>
                This token has no {m} pool on the Uniswap v3 factory the market factory accepts. A
                pool needs to exist, with liquidity, before a market can launch on it.
              </p>
            ) : (
              <ul className={ui.list}>
                {found.data.pools.map((p) => (
                  <PoolCard
                    key={p.address}
                    factory={factory}
                    pool={p}
                    params={tiers.data}
                    account={account}
                    usdc={usdc.data}
                    cardinality={cardinality.data}
                    now={now}
                  />
                ))}
              </ul>
            )}
          </>
        ))}
    </section>
  );
}
