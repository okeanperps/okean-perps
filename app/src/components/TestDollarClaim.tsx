"use client";

import type { Address } from "viem";
import { testUsdcAbi } from "@/generated/abis";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import { useTestDollar } from "@/hooks/useTestTokens";
import { useTransaction } from "@/hooks/useTransaction";
import { useConnection } from "@/hooks/useWallet";
import { clientFor } from "@/lib/client";
import { formatDuration, formatUsdc, formatUtc } from "@/lib/format";
import { NETWORKS, type NetworkKey } from "@/lib/network";
import { claimTestDollar } from "@/lib/tx";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";

/** Under this many test dollars (6 decimals) a wallet is offered a claim: 100. */
export const LOW_TEST_BALANCE = 100_000_000n;

/**
 * "Get free test tokens": on a test network, when the connected wallet holds few of its test
 * dollars (under 100, or under `needed`), a claim from the token's own faucet, with when the next
 * one opens. Never shown on a main network. A wallet with no gas on the network is told so, with
 * the network's gas faucet.
 */
export function TestDollarClaim({
  network,
  token,
  needed = 0n,
}: {
  network: NetworkKey;
  /** The network's test dollar; nothing shows until it is known. */
  token: Address | null | undefined;
  /** What the form the claim sits in needs from the wallet. */
  needed?: bigint;
}) {
  const settings = NETWORKS[network];
  const connection = useConnection();
  const wallet = connection.status === "connected" ? connection.address : undefined;
  const state = useTestDollar(network, token, wallet);
  const symbol = useMarginSymbol(network);
  const tx = useTransaction();
  const now = useNow(15_000);

  if (!settings.IS_TESTNET || !token || !wallet || !state.data) return null;
  const { amount, nextClaimAt, balance, gas } = state.data;
  const floor = needed > LOW_TEST_BALANCE ? needed : LOW_TEST_BALANCE;
  if (balance >= floor && tx.state.status === "idle") return null;

  const waiting = nextClaimAt > now;
  const noGas = gas === 0n;
  const claimed = async () =>
    (await clientFor(network).readContract({
      address: token,
      abi: testUsdcAbi,
      functionName: "nextClaimAt",
      args: [wallet],
    })) > BigInt(Math.floor(Date.now() / 1000));

  return (
    <div className={ui.panel} role="group" aria-label={`Free ${symbol}`}>
      <p>
        {balance === 0n
          ? `Your wallet holds no ${symbol}.`
          : `Your wallet holds ${formatUsdc(balance)} ${symbol}${needed > balance ? ", less than this needs" : ""}.`}{" "}
        {symbol} is a free test token of no value: each claim gives {formatUsdc(amount)}.
      </p>
      {noGas && settings.GAS_FAUCET && (
        <p className={ui.warn}>
          Your wallet has no {settings.GAS_TOKEN.symbol} on {settings.FAMILY} testnet to pay the gas
          a claim costs. Get free {settings.GAS_TOKEN.symbol} from the{" "}
          <a href={settings.GAS_FAUCET.url} target="_blank" rel="noopener noreferrer">
            {settings.GAS_FAUCET.name}
          </a>{" "}
          first.
        </p>
      )}
      {waiting && (
        <p className={ui.hint}>
          Your next claim opens at {formatUtc(nextClaimAt)}, in {formatDuration(nextClaimAt - now)}.
        </p>
      )}
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.buttonQuiet}
          disabled={tx.busy || waiting || noGas}
          onClick={() =>
            void tx.run([
              {
                label: `Claim ${symbol}`,
                send: () => claimTestDollar(network, token),
                done: claimed,
              },
            ])
          }
        >
          Get free test tokens
        </button>
      </div>
      <TxStatus
        state={tx.state}
        doneText={`${formatUsdc(amount)} ${symbol} claimed.`}
        onRetry={() => void tx.retry()}
        chain={settings.CHAIN_LABEL}
      />
    </div>
  );
}
