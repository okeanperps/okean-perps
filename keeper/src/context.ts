import type {PublicClient} from "viem";
import type {Config} from "./config.js";
import type {Logger} from "./log.js";
import {describeError, withRetry} from "./retry.js";
import type {Sender} from "./tx.js";

/** What every part of a pass works with. */
export interface KeeperContext {
  publicClient: PublicClient;
  sender: Sender;
  config: Config;
  log: Logger;
  /** Runs a read, retrying RPC failures with backoff. */
  read<T>(fn: () => Promise<T>): Promise<T>;
}

export function createContext(
  publicClient: PublicClient,
  sender: Sender,
  config: Config,
  log: Logger,
): KeeperContext {
  const retry = {
    attempts: config.rpcRetries,
    baseMs: config.rpcRetryBaseMs,
    maxMs: config.rpcRetryMaxMs,
  };
  return {
    publicClient,
    sender,
    config,
    log,
    read: (fn) =>
      withRetry(fn, retry, (attempt, delayMs, err) =>
        log.warn("rpc_retry", {attempt, delayMs, reason: describeError(err)}),
      ),
  };
}
