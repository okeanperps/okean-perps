"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type { Hash, TransactionReceipt } from "viem";
import { describeError } from "@/lib/errors";
import { isTransientRpcError, retryWait } from "@/lib/rpc";
import { selectedNetwork } from "@/lib/selectedNetwork";
import { loadWallet } from "@/lib/walletLoader";

export interface TxStep {
  /** What the step does, e.g. "Allow USDG". */
  label: string;
  /** Simulates and sends the transaction, returning its hash. */
  send: () => Promise<Hash>;
  /**
   * Checks what the transaction did once it is in a block, throwing if it did not do what the
   * step is for: a call that succeeds can still report that the call inside it failed.
   */
  check?: (receipt: TransactionReceipt) => void;
  /**
   * Whether what the step is for is already on chain. Asked before the step is sent again after
   * a failure, so a retry never sends it twice; a step with it is also retried on its own when
   * the RPC turns its request away.
   */
  done?: () => Promise<boolean>;
}

export type TxState =
  | { status: "idle" }
  | { status: "wallet" | "pending" | "retrying"; step: number; total: number; label: string }
  | { status: "done" }
  | { status: "error"; message: string; step: number; total: number; label: string };

/** Tries a step gets on its own after the RPC turns its request away, after the first. */
const AUTO_RETRIES = 3;
const RETRY = { retries: AUTO_RETRIES, firstWaitMs: 1_500, maxWaitMs: 8_000 };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Plan {
  steps: readonly TxStep[];
  /** The step to go on from. */
  next: number;
  /** The step's transaction, once sent: a retry waits for it rather than sending another. */
  hash: Hash | null;
}

/**
 * Runs one or more transactions in order: each is confirmed in the wallet, then waited for on
 * chain. Chain reads refresh after the last one, or after a failure part way. A second run while
 * one is going does nothing, so a double press sends nothing twice. After a failure, `retry`
 * goes on from the step that failed: a transaction already sent is waited for again rather than
 * sent again, and a step whose effect is already on chain is skipped.
 */
export function useTransaction() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: "idle" });
  const running = useRef(false);
  const plan = useRef<Plan | null>(null);

  const execute = useCallback(
    async (resuming: boolean): Promise<boolean> => {
      const p = plan.current;
      if (!p || running.current) return false;
      running.current = true;
      const start = p.next;
      try {
        for (let i = start; i < p.steps.length; i++) {
          const step = p.steps[i]!;
          if (i !== start) p.hash = null;
          p.next = i;
          // Going on after a failure: what is already on chain is not sent again.
          let again = resuming && i === start;
          for (let attempt = 0; ; attempt++) {
            try {
              if (p.hash === null) {
                if (again && step.done && (await step.done())) break;
                setState({ status: "wallet", step: i, total: p.steps.length, label: step.label });
                p.hash = await step.send();
              }
              setState({ status: "pending", step: i, total: p.steps.length, label: step.label });
              const { config, core } = await loadWallet();
              const receipt = await core.waitForTransactionReceipt(config, { hash: p.hash });
              if (receipt.status !== "success") {
                p.hash = null;
                throw new Error(`${step.label} did not go through on chain.`);
              }
              step.check?.(receipt as TransactionReceipt);
              break;
            } catch (error) {
              // The RPC turned the request away. A sent transaction is waited for again; an
              // unsent step is sent again only when it can tell it is not on chain already.
              const canRetry = p.hash !== null || step.done !== undefined;
              if (attempt >= AUTO_RETRIES || !canRetry || !isTransientRpcError(error)) throw error;
              setState({ status: "retrying", step: i, total: p.steps.length, label: step.label });
              await sleep(retryWait(attempt, RETRY));
              again = true;
            }
          }
        }
        plan.current = null;
        setState({ status: "done" });
        return true;
      } catch (error) {
        const step = p.steps[p.next]!;
        setState({
          status: "error",
          message: describeError(error),
          step: p.next,
          total: p.steps.length,
          label: step.label,
        });
        return false;
      } finally {
        running.current = false;
        await queryClient.invalidateQueries({ queryKey: ["chain"] });
      }
    },
    [queryClient],
  );

  const run = useCallback(
    (steps: readonly TxStep[]): Promise<boolean> => {
      if (running.current) return Promise.resolve(false);
      plan.current = { steps, next: 0, hash: null };
      return execute(false);
    },
    [execute],
  );

  /** Goes on from the step that failed. */
  const retry = useCallback(() => execute(true), [execute]);

  const reset = useCallback(() => {
    if (running.current) return;
    plan.current = null;
    setState({ status: "idle" });
  }, []);
  const busy =
    state.status === "wallet" || state.status === "pending" || state.status === "retrying";
  return { state, run, retry, reset, busy };
}

/**
 * One line describing the state, for a status region read by screen readers. `chain` names the
 * chain the transactions go to: the selected network's unless given.
 */
export function describeTx(
  state: TxState,
  doneText: string,
  chain: string = selectedNetwork().CHAIN_LABEL,
): string | null {
  // Counted from the run itself: the form's own steps may have changed since it started.
  const step = (s: { step: number; total: number }) =>
    s.total > 1 ? `Step ${s.step + 1} of ${s.total}: ` : "";
  switch (state.status) {
    case "idle":
      return null;
    case "wallet":
      return `${step(state)}confirm "${state.label}" in your wallet.`;
    case "pending":
      return `${step(state)}waiting for ${chain} to include "${state.label}".`;
    case "retrying":
      return `${step(state)}${chain} turned the request for "${state.label}" away; trying again.`;
    case "done":
      return doneText;
    case "error":
      return state.total > 1
        ? `${step(state)}"${state.label}" failed. ${state.message}`
        : state.message;
  }
}
