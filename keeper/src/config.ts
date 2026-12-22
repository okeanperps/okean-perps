import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {type Address, type Hex, isAddress, parseGwei} from "viem";
import {z} from "zod";
import {
  assertDemoPricesChain,
  ELYSIUM_TESTNET_ID,
  KEEPER_CHAIN_IDS,
  ROBINHOOD_TESTNET_ID,
} from "./chain.js";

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
  /** Where the account scan's progress is kept across restarts. */
  scanCacheFile: string;
  /** Pause between two requests of the background account scan, in ms. */
  scanPauseMs: number;
  /** Demo price moves, testnets only; undefined when DEMO_PRICES is off. */
  demoPrices: DemoPricesConfig | undefined;
}

export interface DemoPricesConfig {
  /** Seconds between two rounds of demo swaps. */
  intervalS: number;
}

export interface LoadedConfig {
  config: Config;
  privateKey: Hex | undefined;
  /** Key of the testnet deployer account the demo swaps are sent from. */
  demoPricesKey: Hex | undefined;
}

/** Seconds between demo rounds when DEMO_PRICE_INTERVAL_S is unset. */
export const DEMO_PRICE_DEFAULT_INTERVAL_S: Readonly<Record<number, number>> = {
  [ROBINHOOD_TESTNET_ID]: 600,
  [ELYSIUM_TESTNET_ID]: 900,
};

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;

const keeperDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const whole = (fallback: number, min = 0) =>
  z.coerce.number().int().min(min).default(fallback);

const envSchema = z.object({
  RPC_URL: z.url({protocol: /^https?$/}),
  CHAIN_ID: whole(ELYSIUM_TESTNET_ID).refine(
    (id) => (KEEPER_CHAIN_IDS as readonly number[]).includes(id),
    `CHAIN_ID must be one of ${KEEPER_CHAIN_IDS.join(", ")}`,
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
    .regex(PRIVATE_KEY, "KEEPER_PRIVATE_KEY must be 0x and 64 hex digits")
    .optional(),
  SCAN_CACHE_FILE: z.string().min(1).optional(),
  SCAN_PAUSE_MS: whole(1000),
  DEMO_PRICES: z.enum(["0", "1"], {error: "DEMO_PRICES must be 0 or 1"}).default("0"),
  DEMO_PRICE_INTERVAL_S: z.coerce.number().int().min(60).optional(),
  DEMO_PRICES_PRIVATE_KEY: z
    .string()
    .regex(PRIVATE_KEY, "DEMO_PRICES_PRIVATE_KEY must be 0x and 64 hex digits")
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
  let demoPrices: DemoPricesConfig | undefined;
  if (e.DEMO_PRICES === "1") {
    assertDemoPricesChain(e.CHAIN_ID);
    if (e.DEMO_PRICES_PRIVATE_KEY === undefined) {
      throw new Error("DEMO_PRICES_PRIVATE_KEY is required when DEMO_PRICES is 1");
    }
    demoPrices = {
      intervalS: e.DEMO_PRICE_INTERVAL_S ?? DEMO_PRICE_DEFAULT_INTERVAL_S[e.CHAIN_ID] ?? 900,
    };
  }
  const deploymentsFile =
    e.DEPLOYMENTS_FILE !== undefined
      ? resolve(e.DEPLOYMENTS_FILE)
      : join(keeperDir, "..", "deployments", `${e.CHAIN_ID}.json`);

  return {
    config: {
      rpcUrl: e.RPC_URL,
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
      demoPrices,
      scanCacheFile:
        e.SCAN_CACHE_FILE !== undefined
          ? resolve(e.SCAN_CACHE_FILE)
          : join(keeperDir, "scan-cache", `${e.CHAIN_ID}.json`),
      scanPauseMs: e.SCAN_PAUSE_MS,
    },
    privateKey: e.KEEPER_PRIVATE_KEY as Hex | undefined,
    demoPricesKey: demoPrices === undefined ? undefined : (e.DEMO_PRICES_PRIVATE_KEY as Hex),
  };
}
