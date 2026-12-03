/**
 * Plain-language messages for contract errors and wallet failures. Error names come from the
 * ABIs, so a revert is explained by what the contract itself said.
 */
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";
import { elysiumTestnet } from "./chain";
import { formatShares, formatUsdc, formatUtc } from "./format";

type Args = readonly unknown[] | undefined;

const big = (args: Args, i: number) => (typeof args?.[i] === "bigint" ? (args[i] as bigint) : 0n);

const CONTRACT_MESSAGES: Record<string, (args: Args) => string> = {
  NoPosition: () => "There is no open position to close.",
  ZeroAmount: () => "Enter an amount above zero.",
  ZeroSize: () => "Enter a size above zero.",
  WithdrawTooLarge: (a) =>
    `You can withdraw at most ${formatUsdc(big(a, 1))} USDC from this market right now.`,
  InsufficientMargin: (a) =>
    `This needs ${formatUsdc(big(a, 0))} USDC of margin and the account has ${formatUsdc(big(a, 1))} USDC.`,
  SlippageExceeded: () =>
    "The price moved past your limit before the transaction ran. Check the new price and try again.",
  PriceNotLive: () =>
    "This market's price is not live. Closing a position and withdrawing margin stay open.",
  MarkOutsideEntryBand: () =>
    "The market price is too far from its short-term average to trade right now. Closing stays open.",
  ReferenceUnavailable: () => "The market's reference price cannot be read right now.",
  PositionBelowMinimum: () =>
    "What would be left is under the market's minimum position size. Close the position in full.",
  OpenInterestCapExceeded: () => "This market is at its size cap.",
  SkewCapExceeded: () => "This trade would push the market past its skew cap.",
  SelfTrade: () =>
    "One account cannot both trade a market and back its vault. This account already does the other here: it has margin or a position, or it created the market or provides its liquidity. Use another account for this.",
  DepositsPaused: () =>
    "Vault deposits open only while the market's price is live and its reference price can be read. Withdrawals stay open.",
  VaultEmpty: () =>
    "This vault's liquidity is worth nothing at the deposit price right now, so new shares cannot be priced.",
  ZeroShares: () => "This amount is too small to buy a vault share.",
  InsufficientShares: (a) => `You hold ${formatShares(big(a, 1))} shares, fewer than requested.`,
  NoWithdrawalRequest: () => "Request a withdrawal first.",
  WithdrawalNotReady: (a) => `The withdrawal opens at ${formatUtc(big(a, 0))}.`,
  WithdrawalExpired: (a) =>
    `The withdrawal window closed at ${formatUtc(big(a, 0))}. Request a new withdrawal.`,
  NoFreeCapital: () =>
    "All of this vault's capital is backing open positions right now. Try again later.",
  LiquidationsPaused: () => "Liquidations are paused while the price is paused.",
  AccountHealthy: () => "This account is above maintenance and cannot be liquidated.",
  ERC20InsufficientBalance: () => "Your USDC balance is too low for this.",
  ERC20InsufficientAllowance: () => "Allow the market to use your USDC first.",
};

function errorName(error: unknown): { name: string; args: Args } | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) {
    return { name: reverted.data.errorName, args: reverted.data.args };
  }
  return null;
}

export function describeError(error: unknown): string {
  const decoded = errorName(error);
  if (decoded) {
    const message = CONTRACT_MESSAGES[decoded.name];
    return message ? message(decoded.args) : `The contract refused this (${decoded.name}).`;
  }
  if (error instanceof BaseError && error.walk((e) => e instanceof UserRejectedRequestError)) {
    return "You cancelled the request in your wallet.";
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "ConnectorChainMismatchError" || name === "ChainMismatchError") {
    return `Switch your wallet to ${elysiumTestnet.name} first.`;
  }
  if (name === "ConnectorNotConnectedError") return "Connect a wallet first.";
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
