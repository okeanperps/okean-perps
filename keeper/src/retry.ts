import {
  BaseError,
  ContractFunctionRevertedError,
  HttpRequestError,
  NonceTooHighError,
  NonceTooLowError,
  TimeoutError,
} from "viem";

export type ErrorKind = "revert" | "nonce" | "rpc" | "other";

export interface RetryOptions {
  /** Retries after the first try. */
  attempts: number;
  baseMs: number;
  maxMs: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const NONCE_MESSAGE =
  /nonce too low|nonce too high|nonce has already been used|already known|replacement transaction underpriced|invalid nonce/i;
const RPC_MESSAGE =
  /fetch failed|econnrefused|econnreset|etimedout|enotfound|socket hang up|network|timed? ?out|rate limit|too many requests|503|502|504/i;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Delay before retry number `attempt` (0-based): doubling from `baseMs`, capped, with jitter. */
export function backoffDelay(
  attempt: number,
  baseMs: number,
  maxMs: number,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.round(ceiling * (0.5 + random() / 2));
}

function messageOf(err: unknown): string {
  if (err instanceof BaseError) return `${err.shortMessage} ${err.details ?? ""}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

/** Sorts an error into what the keeper does about it. */
export function classify(err: unknown): ErrorKind {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof ContractFunctionRevertedError)) return "revert";
    if (err.walk((e) => e instanceof NonceTooLowError || e instanceof NonceTooHighError)) {
      return "nonce";
    }
    if (err.walk((e) => e instanceof HttpRequestError || e instanceof TimeoutError)) {
      return "rpc";
    }
  }
  const message = messageOf(err);
  if (NONCE_MESSAGE.test(message)) return "nonce";
  if (RPC_MESSAGE.test(message)) return "rpc";
  return "other";
}

/** The revert's error name or reason, else a short message. */
export function describeError(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      return revert.data?.errorName ?? revert.reason ?? revert.shortMessage;
    }
    return err.details ? `${err.shortMessage} (${err.details})` : err.shortMessage;
  }
  return messageOf(err);
}

/**
 * Runs `fn`, retrying RPC failures with exponential backoff and jitter. Any other error is
 * thrown at once; an RPC failure is thrown after the last retry.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions,
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void,
): Promise<T> {
  const wait = options.sleep ?? sleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (classify(err) !== "rpc" || attempt >= options.attempts) throw err;
      const delay = backoffDelay(attempt, options.baseMs, options.maxMs, options.random);
      onRetry?.(attempt + 1, delay, err);
      await wait(delay);
    }
  }
}
