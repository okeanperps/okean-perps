import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  UserRejectedRequestError,
} from "viem";
import { beforeEach, describe, expect, it } from "vitest";
import { describeError } from "@/lib/errors";
import { marketAbi } from "@/lib/tx";
import { marginTokenRead } from "./fixtures";

function reverted(errorName: string, args: readonly unknown[]) {
  const data = encodeErrorResult({ abi: marketAbi, errorName, args } as never);
  const cause = new ContractFunctionRevertedError({
    abi: marketAbi,
    data,
    functionName: "withdrawMargin",
  });
  return new ContractFunctionExecutionError(cause, {
    abi: marketAbi,
    args: [1n],
    functionName: "withdrawMargin",
  });
}

// The margin token as the factory names it on testnet, as the page reads it.
beforeEach(() => {
  marginTokenRead("USDC");
});

describe("describeError", () => {
  it("explains market errors with their amounts", () => {
    expect(describeError(reverted("WithdrawTooLarge", [500_000_000n, 125_500_000n]))).toBe(
      "You can withdraw at most 125.50 USDC from this market right now.",
    );
    expect(describeError(reverted("NoPosition", []))).toBe("There is no open position to close.");
    expect(describeError(reverted("WithdrawalNotReady", [1_796_306_700n]))).toBe(
      "The withdrawal opens at 2026-12-03 14:05 UTC.",
    );
  });

  it("explains the wind-down's refusals", () => {
    expect(describeError(reverted("WindingDown", []))).toMatch(/winding down, so it is close-only/);
    expect(describeError(reverted("WindDownAlreadyStarted", []))).toBe(
      "This market's wind-down has already started.",
    );
    expect(describeError(reverted("WindDownNotExpired", [1_796_306_700n]))).toBe(
      "Positions left in this market can be closed by anyone from 2026-12-03 14:05 UTC.",
    );
    expect(describeError(reverted("WindDownNotExpired", [0n]))).toMatch(/not winding down/);
    expect(describeError(reverted("NotCreator", ["0x" + "11".repeat(20)]))).toBe(
      "Only this market's creator can do this.",
    );
  });

  it("explains a USDC transfer failing inside a market call", () => {
    expect(
      describeError(reverted("ERC20InsufficientBalance", ["0x" + "11".repeat(20), 0n, 1n])),
    ).toBe("Your USDC balance is too low for this.");
  });

  it("names an error it has no wording for", () => {
    expect(describeError(reverted("InvalidMaxOpenInterest", [1n]))).toBe(
      "The contract refused this (InvalidMaxOpenInterest).",
    );
  });

  it("explains a cancelled wallet request", () => {
    const error = new BaseError("request failed", {
      cause: new UserRejectedRequestError(new Error("rejected")),
    });
    expect(describeError(error)).toBe("You cancelled the request in your wallet.");
  });

  it("asks for the right network on a chain mismatch", () => {
    const error = new Error("mismatch");
    error.name = "ConnectorChainMismatchError";
    expect(describeError(error)).toBe("Switch your wallet to Elysium Testnet first.");
  });
});
