"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Hash } from "viem";
import { describeError } from "@/lib/errors";
import { selectedNetwork } from "@/lib/selectedNetwork";
import { loadWallet } from "@/lib/walletLoader";

export interface TxStep {
  /** What the step does, e.g. "Allow USDG". */
  label: string;
  /** Simulates and sends the transaction, returning its hash. */
  send: () => Promise<Hash>;
}

export type TxState =
  | { status: "idle" }
  | { status: "wallet" | "pending"; step: number; label: string }
  | { status: "done" }
  | { status: "error"; message: string };

/**
 * Runs one or more transactions in order: each is confirmed in the wallet, then waited for on
 * chain. Chain reads refresh after the last one, or after a failure part way.
 */
export function useTransaction() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: "idle" });

  const run = useCallback(
    async (steps: readonly TxStep[]): Promise<boolean> => {
      try {
        for (const [i, step] of steps.entries()) {
          setState({ status: "wallet", step: i, label: step.label });
          const hash = await step.send();
          setState({ status: "pending", step: i, label: step.label });
          const { config, core } = await loadWallet();
          const receipt = await core.waitForTransactionReceipt(config, { hash });
          if (receipt.status !== "success") {
            throw new Error(`${step.label} did not go through on chain.`);
          }
        }
        setState({ status: "done" });
        return true;
      } catch (error) {
        setState({ status: "error", message: describeError(error) });
        return false;
      } finally {
        await queryClient.invalidateQueries({ queryKey: ["chain"] });
      }
    },
    [queryClient],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  const busy = state.status === "wallet" || state.status === "pending";
  return { state, run, reset, busy };
}

/** One line describing the state, for a status region read by screen readers. */
export function describeTx(state: TxState, total: number, doneText: string): string | null {
  switch (state.status) {
    case "idle":
      return null;
    case "wallet":
      return `${total > 1 ? `Step ${state.step + 1} of ${total}: ` : ""}confirm "${state.label}" in your wallet.`;
    case "pending":
      return `${total > 1 ? `Step ${state.step + 1} of ${total}: ` : ""}waiting for ${selectedNetwork().CHAIN_LABEL} to include "${state.label}".`;
    case "done":
      return doneText;
    case "error":
      return state.message;
  }
}
