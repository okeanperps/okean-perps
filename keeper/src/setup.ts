import {
  type Address,
  createPublicClient,
  createWalletClient,
  type Hex,
  http,
  type PublicClient,
  type Transport,
} from "viem";
import {generatePrivateKey, privateKeyToAccount} from "viem/accounts";
import {keeperChain} from "./chain.js";
import type {Config} from "./config.js";
import {createContext, type KeeperContext} from "./context.js";
import {type KeeperDeployments, readDeployments} from "./deployments.js";
import {Keeper} from "./keeper.js";
import type {Logger} from "./log.js";
import {type KeeperWallet, Sender} from "./tx.js";

export interface KeeperSetupOptions {
  config: Config;
  privateKey: Hex | undefined;
  log: Logger;
  /** Defaults to batched HTTP to the configured RPC. */
  transport?: Transport;
  pollingIntervalMs?: number;
}

export interface KeeperSetup {
  keeper: Keeper;
  ctx: KeeperContext;
  account: Address;
  publicClient: PublicClient;
  deployments: KeeperDeployments;
}

/**
 * Builds the clients, checks the RPC is on the configured chain, reads the deployments file
 * and returns a keeper ready to run. Without a key (a dry run) nothing can be sent.
 */
export async function createKeeper(opts: KeeperSetupOptions): Promise<KeeperSetup> {
  const {config, privateKey, log} = opts;
  const chain = keeperChain(config.chainId, config.rpcUrl);
  const transport = opts.transport ?? http(config.rpcUrl, {batch: true, retryCount: 0});
  const publicClient = createPublicClient({
    chain,
    transport,
    pollingInterval: opts.pollingIntervalMs ?? 1000,
  }) as PublicClient;

  let account: Address;
  let walletClient: KeeperWallet | null = null;
  if (config.dryRun) {
    account = config.keeperAddress ?? privateKeyToAccount(generatePrivateKey()).address;
  } else {
    if (privateKey === undefined) throw new Error("KEEPER_PRIVATE_KEY is required");
    const signer = privateKeyToAccount(privateKey);
    account = signer.address;
    walletClient = createWalletClient({account: signer, chain, transport});
  }

  const sender = new Sender({
    publicClient,
    walletClient,
    account,
    maxFeePerGas: config.maxFeePerGas,
    receiptTimeoutMs: config.receiptTimeoutMs,
    retry: {attempts: config.rpcRetries, baseMs: config.rpcRetryBaseMs, maxMs: config.rpcRetryMaxMs},
    log,
  });
  const ctx = createContext(publicClient, sender, config, log);

  const chainId = await ctx.read(() => publicClient.getChainId());
  if (chainId !== config.chainId) {
    throw new Error(`RPC is on chain ${chainId}, expected ${config.chainId}`);
  }
  const deployments = readDeployments(config.deploymentsFile, config.chainId);
  const keeper = new Keeper(ctx, deployments.factory, deployments.deployBlock);
  return {keeper, ctx, account, publicClient, deployments};
}
