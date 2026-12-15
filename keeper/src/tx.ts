import type {
  Abi,
  Account,
  Address,
  Chain,
  Hash,
  PublicClient,
  TransactionReceipt,
  Transport,
  WalletClient,
} from "viem";
import type {LogFields, Logger} from "./log.js";
import {classify, describeError, type RetryOptions, withRetry} from "./retry.js";

export type KeeperWallet = WalletClient<Transport, Chain, Account>;

export interface WriteRequest {
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  /** Log event for a confirmed send, e.g. "price_pushed". */
  action: string;
  fields: LogFields;
  /** Send only when the simulated return value passes this check. */
  accept?: (result: unknown) => boolean;
  /** Extra fields for the confirmed log line, read from the receipt. */
  details?: (receipt: TransactionReceipt) => LogFields;
}

export type SendStatus =
  | "confirmed"
  | "reverted"
  | "skipped"
  | "not_needed"
  | "dry_run"
  | "gas_above_cap"
  | "pending";

export interface SendOutcome {
  status: SendStatus;
  result?: unknown;
  receipt?: TransactionReceipt;
}

export interface SenderOptions {
  publicClient: PublicClient;
  /** Null in a dry run: nothing can be sent. */
  walletClient: KeeperWallet | null;
  /** The keeper's address, used for every simulation. */
  account: Address;
  maxFeePerGas: bigint;
  receiptTimeoutMs: number;
  retry: RetryOptions;
  log: Logger;
}

interface Fees {
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
}

const GAS_HEADROOM_PERCENT = 120n;

/**
 * The keeper's only way to send a transaction. Every write is simulated first and dropped if
 * the simulation reverts; the fee is checked against the cap; one transaction is in flight at
 * a time, with the nonce tracked here and re-read from the chain after any nonce error or a
 * receipt that does not arrive in time.
 */
export class Sender {
  private nonce: number | undefined;

  constructor(private readonly opts: SenderOptions) {}

  /** The account every send and simulation is from. */
  get account(): Address {
    return this.opts.account;
  }

  private retry<T>(fn: () => Promise<T>): Promise<T> {
    return withRetry(fn, this.opts.retry, (attempt, delayMs, err) =>
      this.opts.log.warn("rpc_retry", {attempt, delayMs, reason: describeError(err)}),
    );
  }

  async send(req: WriteRequest): Promise<SendOutcome> {
    const {publicClient, walletClient, account, log} = this.opts;
    const call = {
      address: req.address,
      abi: req.abi,
      functionName: req.functionName,
      args: req.args,
      account,
    } as const;

    let result: unknown;
    try {
      ({result} = await this.retry(() => publicClient.simulateContract(call as never)));
    } catch (err) {
      if (classify(err) !== "revert") throw err;
      log.info("skipped", {...req.fields, action: req.action, reason: describeError(err)});
      return {status: "skipped"};
    }
    if (req.accept && !req.accept(result)) return {status: "not_needed", result};

    const fees = await this.fees();
    if (fees === null) {
      log.warn("gas_above_cap", {...req.fields, action: req.action, capWei: this.opts.maxFeePerGas});
      return {status: "gas_above_cap", result};
    }

    if (walletClient === null) {
      log.info("would_send", {...req.fields, action: req.action, function: req.functionName});
      return {status: "dry_run", result};
    }

    const estimate = await this.retry(() => publicClient.estimateContractGas(call as never));
    const gas = (estimate * GAS_HEADROOM_PERCENT) / 100n;

    const hash = await this.submit(walletClient, call, gas, fees);
    let receipt: TransactionReceipt;
    try {
      receipt = await publicClient.waitForTransactionReceipt({
        hash,
        timeout: this.opts.receiptTimeoutMs,
      });
    } catch (err) {
      this.nonce = undefined;
      log.warn("tx_pending", {...req.fields, action: req.action, tx: hash, reason: describeError(err)});
      return {status: "pending", result};
    }

    const fields = {...req.fields, tx: hash, block: receipt.blockNumber, gasUsed: receipt.gasUsed};
    if (receipt.status !== "success") {
      log.warn("tx_reverted", {...fields, action: req.action});
      return {status: "reverted", result, receipt};
    }
    log.info(req.action, {...fields, ...req.details?.(receipt)});
    return {status: "confirmed", result, receipt};
  }

  /** Fees for the next send, or null when the current price is above the cap. */
  private async fees(): Promise<Fees | null> {
    const {publicClient, maxFeePerGas: cap} = this.opts;
    const block = await this.retry(() => publicClient.getBlock({blockTag: "latest"}));
    if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) {
      const gasPrice = await this.retry(() => publicClient.getGasPrice());
      return gasPrice > cap ? null : {gasPrice};
    }
    const base = block.baseFeePerGas;
    const tip = await this.retry(() => publicClient.estimateMaxPriorityFeePerGas());
    if (base + tip > cap) return null;
    const maxFee = base * 2n + tip < cap ? base * 2n + tip : cap;
    return {maxFeePerGas: maxFee, maxPriorityFeePerGas: tip};
  }

  private async pendingNonce(): Promise<number> {
    const {publicClient, account} = this.opts;
    return this.retry(() => publicClient.getTransactionCount({address: account, blockTag: "pending"}));
  }

  private async submit(
    walletClient: KeeperWallet,
    call: object,
    gas: bigint,
    fees: Fees,
  ): Promise<Hash> {
    for (let attempt = 0; ; attempt++) {
      this.nonce ??= await this.pendingNonce();
      const nonce = this.nonce;
      try {
        // Signed locally with the wallet's own account, never by the RPC node.
        const hash = await walletClient.writeContract({
          ...call,
          account: walletClient.account,
          gas,
          nonce,
          ...fees,
        } as never);
        this.nonce = nonce + 1;
        return hash;
      } catch (err) {
        this.nonce = undefined;
        if (classify(err) === "nonce" && attempt === 0) {
          this.opts.log.warn("nonce_reset", {reason: describeError(err)});
          continue;
        }
        throw err;
      }
    }
  }
}
