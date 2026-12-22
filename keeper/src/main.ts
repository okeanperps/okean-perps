import {formatEther} from "viem";
import {loadConfig} from "./config.js";
import {createLogger, type Logger} from "./log.js";
import {describeError} from "./retry.js";
import {createKeeper} from "./setup.js";

async function run(log: Logger, secrets: string[]): Promise<void> {
  const {config, privateKey, demoPricesKey} = loadConfig(process.env, process.argv.slice(2));
  if (privateKey !== undefined) secrets.push(privateKey);
  if (demoPricesKey !== undefined) secrets.push(demoPricesKey);

  const {keeper, ctx, account, publicClient, deployments, demoPrices} = await createKeeper({
    config,
    privateKey,
    demoPricesKey,
    log,
  });
  const balance = await ctx.read(() => publicClient.getBalance({address: account}));
  log.info("start", {
    chainId: config.chainId,
    keeper: account,
    balance: formatEther(balance),
    factory: deployments.factory,
    deployBlock: deployments.deployBlock,
    dryRun: config.dryRun,
    maxFeePerGas: config.maxFeePerGas,
    pollIntervalMs: config.pollIntervalMs,
    priceActiveAge: config.priceActiveAge,
    priceIdleAge: config.priceIdleAge,
    fundingSettleBps: config.fundingSettleBps,
    demoPricesIntervalS: config.demoPrices?.intervalS ?? null,
  });

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  while (!stopping) {
    try {
      await keeper.runOnce();
    } catch (err) {
      log.error("pass_error", {reason: describeError(err)});
    }
    // After the keeper's own pass, on the same connection: never alongside it.
    if (demoPrices !== undefined) await demoPrices.runIfDue();
    if (config.once) break;
    // Between passes, accounts still being read are read in the background, paced; the next
    // pass starts on time whatever the scan has left.
    await keeper.idle(config.pollIntervalMs);
  }
  keeper.saveIfDue(true);
  log.info("stop", {});
}

const secrets: string[] = [];
const log = createLogger({redact: secrets});
run(log, secrets).catch((err: unknown) => {
  log.error("fatal", {reason: describeError(err)});
  process.exitCode = 1;
});
