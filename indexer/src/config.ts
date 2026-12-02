import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value) => getAddress(value));

/** deployments/<chainId>.json, as written by the contracts deploy script. */
export const deploymentsSchema = z.object({
  chainId: z.number().int().positive(),
  deployBlock: z.number().int().nonnegative(),
  contracts: z.object({
    MarketFactory: address,
    MarketDeployer: address,
    TestUSDC: address,
    TestTokenLauncher: address.optional(),
  }),
  external: z.object({ UniswapV3Factory: address }).partial().optional(),
});

export type Deployments = z.infer<typeof deploymentsSchema>;

const envSchema = z.object({
  ELYSIUM_TESTNET_RPC_URL: z.url(),
  DEPLOYMENTS_PATH: z.string().min(1).default("../deployments/99801.json"),
  DATABASE_PATH: z.string().min(1).default("./data/indexer.sqlite"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8787),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
  LOG_RANGE_MAX: z.coerce.number().int().min(1).default(2000),
  REORG_DEPTH: z.coerce.number().int().min(1).default(128),
  SNAPSHOT_INTERVAL_S: z.coerce.number().int().min(1).default(60),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
});

export interface Config {
  rpcUrl: string;
  databasePath: string;
  host: string;
  port: number;
  pollIntervalMs: number;
  logRangeMax: number;
  reorgDepth: number;
  snapshotIntervalS: number;
  logLevel: "trace" | "debug" | "info" | "warn" | "error";
  chainId: number;
  deployBlock: bigint;
  factory: Address;
}

export class ConfigError extends Error {}

function issues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

export function parseDeployments(raw: unknown): Deployments {
  const parsed = deploymentsSchema.safeParse(raw);
  if (!parsed.success) throw new ConfigError(`deployments file is invalid: ${issues(parsed.error)}`);
  return parsed.data;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(`environment is invalid: ${issues(parsed.error)}`);
  const e = parsed.data;

  let raw: unknown;
  const path = resolve(e.DEPLOYMENTS_PATH);
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot read the deployments file (${e.DEPLOYMENTS_PATH}): ${String(error)}`);
  }
  const d = parseDeployments(raw);

  return {
    rpcUrl: e.ELYSIUM_TESTNET_RPC_URL,
    databasePath: e.DATABASE_PATH,
    host: e.HOST,
    port: e.PORT,
    pollIntervalMs: e.POLL_INTERVAL_MS,
    logRangeMax: e.LOG_RANGE_MAX,
    reorgDepth: e.REORG_DEPTH,
    snapshotIntervalS: e.SNAPSHOT_INTERVAL_S,
    logLevel: e.LOG_LEVEL,
    chainId: d.chainId,
    deployBlock: BigInt(d.deployBlock),
    factory: d.contracts.MarketFactory,
  };
}
