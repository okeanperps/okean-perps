/**
 * Plain-language messages for contract errors and wallet failures. Error names come from the
 * ABIs, so a revert is explained by what the contract itself said.
 */
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";
import { formatShares, formatUsdc, formatUtc } from "./format";
import { currentMarginSymbol } from "./marginToken";
import { isTransientRpcError } from "./rpc";
import { selectedNetwork } from "./selectedNetwork";

type Args = readonly unknown[] | undefined;

const big = (args: Args, i: number) => (typeof args?.[i] === "bigint" ? (args[i] as bigint) : 0n);

/** Each contract error's message, given its arguments and the margin token's symbol `m`. */
const CONTRACT_MESSAGES: Record<string, (args: Args, m: string) => string> = {
  NoPosition: () => "There is no open position to close.",
  ZeroAmount: () => "Enter an amount above zero.",
  ZeroSize: () => "Enter a size above zero.",
  WithdrawTooLarge: (a, m) =>
    `You can withdraw at most ${formatUsdc(big(a, 1))} ${m} from this market right now.`,
  InsufficientMargin: (a, m) =>
    `This needs ${formatUsdc(big(a, 0))} ${m} of margin and the account has ${formatUsdc(big(a, 1))} ${m}.`,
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
  PriceOutOfRange: () => "The market's price is outside the range it can trade at.",
  SideSizeExceeded: () => "This side of the market is at the largest size it can hold.",
  CreatorStakeBelowMinimum: (a, m) =>
    `New positions are closed: the creator's stake is ${formatUsdc(big(a, 0))} ${m}, under the tier's ${formatUsdc(big(a, 1))} ${m} minimum. Closing stays open.`,
  NotGenuinePool: () => "This is not a pool of the Uniswap v3 factory the market factory accepts.",
  NotUsdcPool: (_a, m) => `This pool does not pair its token with the factory's ${m}.`,
  UnsupportedDecimals: (a) => `Tokens with ${big(a, 0)} decimals are not supported; at most 18.`,
  TickSpacingTooNarrow: () =>
    "This pool's fee level is too fine for a market. Use a pool with a fee of 0.05% or more.",
  AlreadyRegistered: () => "This pool is already registered; its watch period has started.",
  PoolNotRegistered: () => "Register this pool first; launch opens after its watch period.",
  PoolTooYoung: (a) => `This tier opens for this pool at ${formatUtc(big(a, 0))}.`,
  InsufficientHistory: () =>
    "The pool does not have 30 minutes of price history yet. It builds as the pool trades.",
  InsufficientDepth: (a, m) =>
    `Moving this pool's price 2% costs ${formatUsdc(big(a, 0))} ${m}; this tier needs ${formatUsdc(big(a, 1))} ${m}.`,
  MarketExists: () =>
    "This pool already has a market. It can be replaced only once that market is inactive.",
  StakeBelowMinimum: (a, m) => `This tier needs a stake of at least ${formatUsdc(big(a, 1))} ${m}.`,
  FaucetCooldown: (a) => `You can claim again at ${formatUtc(big(a, 0))}.`,
  UsdcAboveLimit: () => "The launch would take more test USDC than its set limit.",
  LaunchInProgress: () => "Another launch is in progress. Try again.",
  NotCreator: () => "Only this market's creator can do this.",
  WindingDown: () =>
    "This market is winding down, so it is close-only: new positions, size increases and vault deposits are refused. Closing, reducing and withdrawals stay open.",
  WindDownAlreadyStarted: () => "This market's wind-down has already started.",
  WindDownNotExpired: (a) =>
    big(a, 0) === 0n
      ? "This market is not winding down, so its positions cannot be closed by others."
      : `Positions left in this market can be closed by anyone from ${formatUtc(big(a, 0))}.`,
  LiquidationsPaused: () => "Liquidations are paused while the price is paused.",
  AccountHealthy: () => "This account is above maintenance and cannot be liquidated.",
  ERC20InsufficientBalance: (_a, m) => `Your ${m} balance is too low for this.`,
  ERC20InsufficientAllowance: (_a, m) => `Allow the market to use your ${m} first.`,
};

function errorName(error: unknown): { name: string; args: Args } | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) {
    return { name: reverted.data.errorName, args: reverted.data.args };
  }
  return null;
}

/**
 * `error` in plain words. Amounts are named by `symbol`, the selected network's margin token
 * unless given.
 */
export function describeError(error: unknown, symbol: string = currentMarginSymbol()): string {
  const decoded = errorName(error);
  if (decoded) {
    const message = CONTRACT_MESSAGES[decoded.name];
    return message ? message(decoded.args, symbol) : `The contract refused this (${decoded.name}).`;
  }
  if (error instanceof BaseError && error.walk((e) => e instanceof UserRejectedRequestError)) {
    return "You cancelled the request in your wallet.";
  }
  if (isTransientRpcError(error)) {
    return `${selectedNetwork().CHAIN_LABEL}'s RPC turned the request away, as it does when it is busy. Try again in a moment.`;
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "ConnectorChainMismatchError" || name === "ChainMismatchError") {
    return `Switch your wallet to ${selectedNetwork().CHAIN_NAME} first.`;
  }
  if (name === "ConnectorNotConnectedError") return "Connect a wallet first.";
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
