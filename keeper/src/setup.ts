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
import {RUNE_CHAIN_IDS} from "./actions/runes.js";
import {DemoPrices} from "./demo/prices.js";
import {type KeeperDeployments, readDemoDeployments, readDeployments} from "./deployments.js";
import {Keeper} from "./keeper.js";
import {loadScanCache} from "./scanCache.js";
import type {Logger} from "./log.js";
import {type KeeperWallet, Sender} from "./tx.js";

export interface KeeperSetupOptions {
  config: Config;
  privateKey: Hex | undefined;
  /** Key of the testnet deployer account; used only when demo price moves are on. */
  demoPricesKey?: Hex | undefined;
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
  /** Demo price moves, when DEMO_PRICES is on. */
  demoPrices: DemoPrices | undefined;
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
  // Runes are moved on only on the testnets; a mainnet file never lists a launcher.
  const runeLauncher = RUNE_CHAIN_IDS.includes(config.chainId) ? deployments.runeLauncher : undefined;
  // Saved scan progress, if it is this chain's and this factory's: the scan resumes from it.
  const saved = loadScanCache(config.scanCacheFile, config.chainId, deployments.factory, log);
  const keeper = new Keeper(ctx, deployments.factory, deployments.deployBlock, runeLauncher, {
    pauseMs: config.scanPauseMs,
    saved,
    cacheFile: config.scanCacheFile,
    chainId: config.chainId,
  });

  let demoPrices: DemoPrices | undefined;
  if (config.demoPrices !== undefined) {
    if (opts.demoPricesKey === undefined) throw new Error("DEMO_PRICES_PRIVATE_KEY is required");
    // Its own sender, with its own nonce, over the same paced transport as the keeper's reads.
    const demoSigner = privateKeyToAccount(opts.demoPricesKey);
    const demoSender = new Sender({
      publicClient,
      walletClient: config.dryRun ? null : createWalletClient({account: demoSigner, chain, transport}),
      account: demoSigner.address,
      maxFeePerGas: config.maxFeePerGas,
      receiptTimeoutMs: config.receiptTimeoutMs,
      retry: {attempts: config.rpcRetries, baseMs: config.rpcRetryBaseMs, maxMs: config.rpcRetryMaxMs},
      log,
    });
    demoPrices = new DemoPrices({
      ctx,
      sender: demoSender,
      account: demoSigner.address,
      deployments: readDemoDeployments(config.deploymentsFile, config.chainId),
      intervalS: config.demoPrices.intervalS,
    });
  }
  return {keeper, ctx, account, publicClient, deployments, demoPrices};
}
