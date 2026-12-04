import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {type Address, type Hex, isAddress, parseGwei} from "viem";
import {z} from "zod";
import {ELYSIUM_CHAIN_IDS, ELYSIUM_TESTNET_ID} from "./chain.js";

/** Everything the keeper runs with, safe to log: the key is never part of it. */
export interface Config {
  rpcUrl: string;
  chainId: number;
  deploymentsFile: string;
  /** Highest fee per gas paid, in wei. */
  maxFeePerGas: bigint;
  pollIntervalMs: number;
  /** Seconds after which a market with open interest gets a price push. */
  priceActiveAge: bigint;
  /** Seconds after which any market gets a price push. */
  priceIdleAge: bigint;
  /** Settle an account's funding once it owes this share of its margin; 0 turns it off. */
  fundingSettleBps: bigint;
  logRange: bigint;
  reorgOverlap: bigint;
  receiptTimeoutMs: number;
  rpcRetries: number;
  rpcRetryBaseMs: number;
  rpcRetryMaxMs: number;
  dryRun: boolean;
  once: boolean;
  /** Address used for simulations in a dry run without a key. */
  keeperAddress: Address | undefined;
}

export interface LoadedConfig {
  config: Config;
  privateKey: Hex | undefined;
}

const keeperDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const whole = (fallback: number, min = 0) =>
  z.coerce.number().int().min(min).default(fallback);

const envSchema = z.object({
  ELYSIUM_RPC_URL: z.url({protocol: /^https?$/}),
  CHAIN_ID: whole(ELYSIUM_TESTNET_ID).refine(
    (id) => (ELYSIUM_CHAIN_IDS as readonly number[]).includes(id),
    `CHAIN_ID must be one of ${ELYSIUM_CHAIN_IDS.join(", ")}`,
  ),
  DEPLOYMENTS_FILE: z.string().min(1).optional(),
  MAX_FEE_GWEI: z
    .string({error: "MAX_FEE_GWEI is required"})
    .regex(/^\d+(\.\d+)?$/, "MAX_FEE_GWEI must be a number of gwei")
    .refine((v) => Number(v) > 0, "MAX_FEE_GWEI must be above zero"),
  POLL_INTERVAL_MS: whole(5000, 100),
  PRICE_ACTIVE_AGE: whole(60, 1),
  PRICE_IDLE_AGE: whole(300, 1),
  FUNDING_SETTLE_BPS: whole(2000).pipe(z.number().max(10_000)),
  LOG_RANGE: whole(2000, 1),
  REORG_OVERLAP: whole(20),
  RECEIPT_TIMEOUT_MS: whole(60_000, 1000),
  RPC_RETRIES: whole(5),
  RPC_RETRY_BASE_MS: whole(1000, 1),
  RPC_RETRY_MAX_MS: whole(60_000, 1),
  KEEPER_PRIVATE_KEY: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, "KEEPER_PRIVATE_KEY must be 0x and 64 hex digits")
    .optional(),
  KEEPER_ADDRESS: z
    .string()
    .refine((v) => isAddress(v), "KEEPER_ADDRESS must be an address")
    .optional(),
});

/** Empty strings count as unset, as in a freshly copied .env.example. */
function withoutEmpty(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value.trim() !== "") out[name] = value.trim();
  }
  return out;
}

/** Reads settings from the environment and flags (--dry-run, --once). Throws on a bad setting. */
export function loadConfig(
  env: Record<string, string | undefined>,
  argv: readonly string[] = [],
): LoadedConfig {
  for (const arg of argv) {
    if (arg !== "--dry-run" && arg !== "--once") throw new Error(`Unknown option ${arg}`);
  }
  const parsed = envSchema.safeParse(withoutEmpty(env));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid settings: ${problems.join("; ")}`);
  }
  const e = parsed.data;
  const dryRun = argv.includes("--dry-run");
  if (!dryRun && e.KEEPER_PRIVATE_KEY === undefined) {
    throw new Error("KEEPER_PRIVATE_KEY is required unless --dry-run is given");
  }
  const deploymentsFile =
    e.DEPLOYMENTS_FILE !== undefined
      ? resolve(e.DEPLOYMENTS_FILE)
      : join(keeperDir, "..", "deployments", `${e.CHAIN_ID}.json`);

  return {
    config: {
      rpcUrl: e.ELYSIUM_RPC_URL,
      chainId: e.CHAIN_ID,
      deploymentsFile,
      maxFeePerGas: parseGwei(e.MAX_FEE_GWEI),
      pollIntervalMs: e.POLL_INTERVAL_MS,
      priceActiveAge: BigInt(e.PRICE_ACTIVE_AGE),
      priceIdleAge: BigInt(e.PRICE_IDLE_AGE),
      fundingSettleBps: BigInt(e.FUNDING_SETTLE_BPS),
      logRange: BigInt(e.LOG_RANGE),
      reorgOverlap: BigInt(e.REORG_OVERLAP),
      receiptTimeoutMs: e.RECEIPT_TIMEOUT_MS,
      rpcRetries: e.RPC_RETRIES,
      rpcRetryBaseMs: e.RPC_RETRY_BASE_MS,
      rpcRetryMaxMs: e.RPC_RETRY_MAX_MS,
      dryRun,
      once: argv.includes("--once"),
      keeperAddress: e.KEEPER_ADDRESS,
    },
    privateKey: e.KEEPER_PRIVATE_KEY as Hex | undefined,
  };
}
