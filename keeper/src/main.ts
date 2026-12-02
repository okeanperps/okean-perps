import {formatEther} from "viem";
import {loadConfig} from "./config.js";
import {createLogger, type Logger} from "./log.js";
import {describeError, sleep} from "./retry.js";
import {createKeeper} from "./setup.js";

async function run(log: Logger, secrets: string[]): Promise<void> {
  const {config, privateKey} = loadConfig(process.env, process.argv.slice(2));
  if (privateKey !== undefined) secrets.push(privateKey);

  const {keeper, ctx, account, publicClient, deployments} = await createKeeper({
    config,
    privateKey,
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
    if (config.once) break;
    await sleep(config.pollIntervalMs);
  }
  log.info("stop", {});
}

const secrets: string[] = [];
const log = createLogger({redact: secrets});
run(log, secrets).catch((err: unknown) => {
  log.error("fatal", {reason: describeError(err)});
  process.exitCode = 1;
});
