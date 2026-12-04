import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { ELYSIUM_CHAIN_IDS, ELYSIUM_TESTNET_ID, isElysiumChainId, type ElysiumChainId } from "./chain.js";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value) => getAddress(value));

/** Contracts that exist only on testnet: required there, absent elsewhere. The indexer reads neither. */
const TESTNET_ONLY = ["TestUSDC", "TestTokenLauncher"] as const;

/** deployments/<chainId>.json, as written by the contracts deploy scripts. */
export const deploymentsSchema = z
  .object({
    chainId: z.number().int().positive(),
    deployBlock: z.number().int().nonnegative(),
    contracts: z.object({
      MarketFactory: address,
      MarketDeployer: address,
      TestUSDC: address.optional(),
      TestTokenLauncher: address.optional(),
    }),
    external: z.object({ UniswapV3Factory: address }).partial().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.chainId !== ELYSIUM_TESTNET_ID) return;
    for (const name of TESTNET_ONLY) {
      if (d.contracts[name] === undefined) {
        ctx.addIssue({ code: "custom", path: ["contracts", name], message: `required on chain ${ELYSIUM_TESTNET_ID}` });
      }
    }
  });

export type Deployments = z.infer<typeof deploymentsSchema>;

const envSchema = z.object({
  CHAIN_ID: z.coerce
    .number()
    .int()
    .default(ELYSIUM_TESTNET_ID)
    .refine(isElysiumChainId, `must be one of ${ELYSIUM_CHAIN_IDS.join(", ")}`),
  ELYSIUM_RPC_URL: z.url(),
  DEPLOYMENTS_DIR: z.string().min(1).default("../deployments"),
  DATABASE_PATH: z.string().min(1).optional(),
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
  chainId: ElysiumChainId;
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

/** deployments/<chainId>.json under `dir`: the only deployments file a chain id can use. */
export function deploymentsPath(dir: string, chainId: ElysiumChainId): string {
  return join(dir, `${chainId}.json`);
}

/**
 * Reads the environment and the chain's deployments file. CHAIN_ID picks the chain (testnet by
 * default); the deployments file must be for that same chain.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(`environment is invalid: ${issues(parsed.error)}`);
  const e = parsed.data;
  const chainId = e.CHAIN_ID as ElysiumChainId;

  let raw: unknown;
  const path = deploymentsPath(e.DEPLOYMENTS_DIR, chainId);
  try {
    raw = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot read the deployments file (${path}): ${String(error)}`);
  }
  const d = parseDeployments(raw);
  if (d.chainId !== chainId) {
    throw new ConfigError(`deployments file ${path} is for chain ${d.chainId}, expected ${chainId}`);
  }

  return {
    rpcUrl: e.ELYSIUM_RPC_URL,
    databasePath: e.DATABASE_PATH ?? `./data/${chainId}.sqlite`,
    host: e.HOST,
    port: e.PORT,
    pollIntervalMs: e.POLL_INTERVAL_MS,
    logRangeMax: e.LOG_RANGE_MAX,
    reorgDepth: e.REORG_DEPTH,
    snapshotIntervalS: e.SNAPSHOT_INTERVAL_S,
    logLevel: e.LOG_LEVEL,
    chainId,
    deployBlock: BigInt(d.deployBlock),
    factory: d.contracts.MarketFactory,
  };
}
