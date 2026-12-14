/**
 * The RPC transport every read and wallet request of the app goes through. Calls made together go
 * out as one JSON-RPC batch, which needs no helper contract on chain. An RPC with a pace takes the
 * page's calls a few at a time, spread out, so a page that reads many markets at once is not
 * refused; and a call refused for its rate, or lost to a timeout or a failed request, is tried
 * again with a growing wait. A reverted call is never tried again: the chain answered.
 */
import { http, type EIP1193RequestFn, type Transport } from "viem";
import { envFor } from "./env";
import { NETWORKS, type NetworkKey } from "./network";

export interface RpcPace {
  /** Most calls sent together. */
  calls: number;
  /** Least time between one group of calls and the next. */
  everyMs: number;
}

export interface RetryOptions {
  /** Tries after the first. */
  retries: number;
  /** The wait before the first retry; each later wait doubles, with up to a quarter more. */
  firstWaitMs: number;
  /** The longest wait. */
  maxWaitMs: number;
}

const RETRY: RetryOptions = { retries: 5, firstWaitMs: 500, maxWaitMs: 8_000 };

/** JSON-RPC codes RPCs use for "too many requests": a provider's own, and the standard one. */
const RATE_LIMIT_CODES = new Set([-32017, -32005, 429]);
/** HTTP statuses worth another try: rate limited, or the server or a gateway failed. */
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/** The error and every cause under it. */
function chain(error: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let e: unknown = error;
  for (let depth = 0; e && typeof e === "object" && depth < 8; depth++) {
    out.push(e as Record<string, unknown>);
    e = (e as { cause?: unknown }).cause;
  }
  return out;
}

/** Whether the RPC refused the call for its rate. */
export function isRateLimited(error: unknown): boolean {
  return chain(error).some(
    (e) =>
      (typeof e.code === "number" && RATE_LIMIT_CODES.has(e.code)) ||
      e.status === 429 ||
      (typeof e.message === "string" && /rate limit|too many requests/i.test(e.message)),
  );
}

/**
 * Whether another try may succeed: refused for the rate, timed out, or the request itself failed
 * (no answer, or a failing HTTP status). Not when the chain answered, such as a reverted call.
 */
export function isWorthRetrying(error: unknown): boolean {
  if (isRateLimited(error)) return true;
  return chain(error).some((e) => {
    if (e.name === "TimeoutError") return true;
    if (e.name !== "HttpRequestError") return false;
    return typeof e.status !== "number" || RETRY_STATUSES.has(e.status);
  });
}

/** RPC errors a wallet passes on when the chain's RPC refused or dropped the request it made. */
const WALLET_RPC_ERRORS = new Set([
  "UnknownRpcError",
  "InternalRpcError",
  "LimitExceededRpcError",
  "ResourceUnavailableRpcError",
]);

/**
 * Whether a wallet request failed only because the RPC behind it refused or dropped it, so the
 * same request may go through on another try. Never when the person declined it in the wallet
 * or the chain reverted it.
 */
export function isTransientRpcError(error: unknown): boolean {
  const causes = chain(error);
  const declined = causes.some((e) => e.code === 4001 || e.name === "UserRejectedRequestError");
  const reverted = causes.some(
    (e) =>
      e.name === "ContractFunctionRevertedError" ||
      (typeof e.message === "string" && /revert/i.test(e.message)) ||
      (typeof e.details === "string" && /revert/i.test(e.details)),
  );
  if (declined || reverted) return false;
  return (
    isWorthRetrying(error) ||
    causes.some((e) => typeof e.name === "string" && WALLET_RPC_ERRORS.has(e.name))
  );
}

/** The wait before retry `attempt` (0 for the first). */
export function retryWait(attempt: number, options: RetryOptions = RETRY): number {
  const base = Math.min(options.firstWaitMs * 2 ** attempt, options.maxWaitMs);
  return Math.round(base * (1 + Math.random() / 4));
}

/** How long calls are gathered before they leave together: the batch's own wait. */
const GATHER_MS = 16;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Lets calls through at most `calls` at a time, `everyMs` apart: the calls let through together
 * leave as one batch. One per RPC URL, shared by every client of the page.
 */
export class Pacer {
  private readonly waiting: (() => void)[] = [];
  private lastAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly pace: RpcPace) {}

  /**
   * Keeps the next calls back for `ms`: the wallet sends its own calls to the same RPC, which
   * counts them with the page's.
   */
  hold(ms: number): void {
    this.lastAt = Math.max(this.lastAt, Date.now() + ms - this.pace.everyMs);
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.drain();
  }

  /** Resolves when the call may go. */
  take(): Promise<void> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.drain();
    });
  }

  // Calls are gathered for a moment, so those made together leave together rather than the
  // first alone; then a group of at most `calls` goes, and the next waits `everyMs`.
  private drain() {
    if (this.timer !== null || this.waiting.length === 0) return;
    const wait = Math.max(this.lastAt + this.pace.everyMs - Date.now(), GATHER_MS);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.lastAt = Date.now();
      for (const go of this.waiting.splice(0, this.pace.calls)) go();
      this.drain();
    }, wait);
  }
}

const pacers = new Map<string, Pacer>();

function pacerFor(url: string, pace: RpcPace): Pacer {
  let pacer = pacers.get(url);
  if (!pacer) {
    pacer = new Pacer(pace);
    pacers.set(url, pacer);
  }
  return pacer;
}

/**
 * An HTTP transport to `url` that batches calls, spreads them out by `pace` when there is one,
 * and tries again with a growing wait when another try may succeed.
 */
export function rpcTransport(
  url: string,
  pace: RpcPace | null,
  retry: RetryOptions = RETRY,
): Transport {
  // Calls made within a few milliseconds of each other share a request. With a pace, a batch holds
  // no more calls than the pace lets through at once.
  const inner = http(url, {
    batch: { wait: 16, ...(pace ? { batchSize: pace.calls } : {}) },
    retryCount: 0,
  });
  return (config) => {
    const transport = inner(config);
    const pacer = pace ? pacerFor(url, pace) : null;
    const request = (async (args: Parameters<EIP1193RequestFn>[0], options?: object) => {
      for (let attempt = 0; ; attempt++) {
        if (pacer) await pacer.take();
        try {
          return await transport.request(args, options);
        } catch (error) {
          if (attempt >= retry.retries || !isWorthRetrying(error)) throw error;
          await sleep(retryWait(attempt, retry));
        }
      }
    }) as EIP1193RequestFn;
    return { ...transport, request };
  };
}

/**
 * The transport for `key`'s RPC, the build's own (its NEXT_PUBLIC_..._RPC_URL) or the public
 * default: spread out by the network's pace, and tried again as above.
 */
export function transportFor(key: NetworkKey): Transport {
  return rpcTransport(envFor(key).rpcUrl, NETWORKS[key].RPC_PACE);
}

/** How long the page's own calls wait while the wallet makes the calls a transaction needs. */
export const WALLET_TURN_MS = 2_000;

/**
 * Waits for a turn on `key`'s RPC before the wallet is handed a transaction, then keeps the page's
 * own calls back while the wallet estimates, prices and sends it through the same RPC. Nothing to
 * wait for on an RPC without a pace.
 */
export async function walletTurn(key: NetworkKey): Promise<void> {
  const pace = NETWORKS[key].RPC_PACE;
  if (!pace) return;
  const pacer = pacerFor(envFor(key).rpcUrl, pace);
  await pacer.take();
  pacer.hold(WALLET_TURN_MS);
}
