import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { CHAIN_IDS, ELYSIUM_TESTNET_ID, isChainId, ROBINHOOD_TESTNET_ID, type ChainId, type RpcPace } from "./chain.js";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value) => getAddress(value));

/**
 * Contracts that exist only on a testnet: required there, optional on every mainnet (Elysium and
 * Robinhood Chain). The indexer reads none of them; a deployments file without them is not the
 * testnet's.
 */
const TESTNET_ONLY: Partial<Record<number, readonly ("TestUSDC" | "TestUSDG" | "TestTokenLauncher")[]>> = {
  [ELYSIUM_TESTNET_ID]: ["TestUSDC", "TestTokenLauncher"],
  [ROBINHOOD_TESTNET_ID]: ["TestUSDG", "TestTokenLauncher"],
};

/** deployments/<chainId>.json, as written by the contracts deploy scripts. */
export const deploymentsSchema = z
  .object({
    chainId: z.number().int().positive(),
    deployBlock: z.number().int().nonnegative(),
    contracts: z.object({
      MarketFactory: address,
      MarketDeployer: address,
      TestUSDC: address.optional(),
      TestUSDG: address.optional(),
      TestTokenLauncher: address.optional(),
      /** The rune launcher, on a testnet once it is deployed: its events are indexed too. */
      RuneLauncher: address.optional(),
    }),
    external: z.object({ UniswapV3Factory: address }).partial().optional(),
  })
  .superRefine((d, ctx) => {
    for (const name of TESTNET_ONLY[d.chainId] ?? []) {
      if (d.contracts[name] === undefined) {
        ctx.addIssue({ code: "custom", path: ["contracts", name], message: `required on chain ${d.chainId}` });
      }
    }
  });

export type Deployments = z.infer<typeof deploymentsSchema>;

const envSchema = z.object({
  CHAIN_ID: z.coerce
    .number()
    .int()
    .default(ELYSIUM_TESTNET_ID)
    .refine(isChainId, `must be one of ${CHAIN_IDS.join(", ")}`),
  RPC_URL: z.url(),
  DEPLOYMENTS_DIR: z.string().min(1).default("../deployments"),
  DATABASE_PATH: z.string().min(1).optional(),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8787),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
  LOG_RANGE_MAX: z.coerce.number().int().min(1).default(2000),
  REORG_DEPTH: z.coerce.number().int().min(1).default(128),
  SNAPSHOT_INTERVAL_S: z.coerce.number().int().min(1).default(60),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
  RPC_PACE_CALLS: z.coerce.number().int().min(0).default(0),
  RPC_PACE_MS: z.coerce.number().int().min(1).default(1000),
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
  chainId: ChainId;
  deployBlock: bigint;
  factory: Address;
  /** The rune launcher, when the deployments file lists one. */
  runeLauncher: Address | undefined;
  /** At most this many RPC calls per interval; none when RPC_PACE_CALLS is 0. */
  rpcPace: RpcPace | undefined;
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
export function deploymentsPath(dir: string, chainId: ChainId): string {
  return join(dir, `${chainId}.json`);
}

/**
 * Reads the environment and the chain's deployments file. CHAIN_ID picks the chain (Elysium
 * testnet by default); the deployments file must be for that same chain.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(`environment is invalid: ${issues(parsed.error)}`);
  const e = parsed.data;
  const chainId = e.CHAIN_ID as ChainId;

  // Messages name the file, never the folder it is in: they end up in logs.
  let raw: unknown;
  const file = `${chainId}.json`;
  try {
    raw = JSON.parse(readFileSync(resolve(deploymentsPath(e.DEPLOYMENTS_DIR, chainId)), "utf8"));
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const reason = typeof code === "string" ? code : error instanceof SyntaxError ? "not JSON" : "unreadable";
    throw new ConfigError(`cannot read the deployments file ${file} in DEPLOYMENTS_DIR (${reason})`);
  }
  const d = parseDeployments(raw);
  if (d.chainId !== chainId) {
    throw new ConfigError(`deployments file ${file} is for chain ${d.chainId}, expected ${chainId}`);
  }

  return {
    rpcUrl: e.RPC_URL,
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
    runeLauncher: d.contracts.RuneLauncher,
    rpcPace: e.RPC_PACE_CALLS === 0 ? undefined : { calls: e.RPC_PACE_CALLS, everyMs: e.RPC_PACE_MS },
  };
}
