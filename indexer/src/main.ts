import { serve } from "@hono/node-server";
import { createApi } from "./api/server.js";
import { createClient, elysiumTestnet } from "./chain.js";
import { ConfigError, loadConfig } from "./config.js";
import { DatabaseMismatchError, openDatabase } from "./db/db.js";
import { createLogger } from "./log.js";
import { Indexer } from "./sync/indexer.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger(config.logLevel);

  if (config.chainId !== elysiumTestnet.id) {
    throw new ConfigError(`deployments file is for chain ${config.chainId}, expected ${elysiumTestnet.id}`);
  }
  const client = createClient(config.rpcUrl);
  const rpcChainId = await client.getChainId();
  if (rpcChainId !== config.chainId) {
    throw new ConfigError(`RPC serves chain ${rpcChainId}, expected ${config.chainId}`);
  }

  const db = openDatabase(config.databasePath, {
    chainId: config.chainId,
    deployBlock: config.deployBlock,
    factory: config.factory,
  });
  const indexer = new Indexer(db, client, config, log);
  const app = createApi({
    db,
    chainId: config.chainId,
    deployBlock: config.deployBlock,
    status: () => indexer.status(),
    log,
  });

  indexer.start();
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    log.info({ host: info.address, port: info.port, from: config.deployBlock.toString() }, "indexer started");
  });

  const shutdown = async (signal: string) => {
    log.info({ signal }, "stopping");
    server.close();
    await indexer.stop();
    db.close();
    process.exit(0);
  };
  process.once("SIGINT", (s) => void shutdown(s));
  process.once("SIGTERM", (s) => void shutdown(s));
}

main().catch((error: unknown) => {
  const known = error instanceof ConfigError || error instanceof DatabaseMismatchError;
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ level: "fatal", time: new Date().toISOString(), service: "indexer", msg: known ? message : `failed to start: ${message}` })}\n`,
  );
  process.exit(1);
});
