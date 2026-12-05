import {readFileSync} from "node:fs";
import {type Address, getAddress, isAddress} from "viem";
import {z} from "zod";
import {ELYSIUM_TESTNET_ID} from "./chain.js";

const address = z
  .string()
  .refine((v) => isAddress(v, {strict: false}), "not an address")
  .transform((v) => getAddress(v));

/** Contracts only Elysium testnet has; optional on every other chain, and the keeper never reads them. */
const TESTNET_ONLY = ["TestUSDC", "TestTokenLauncher"] as const;

/** deployments/<chainId>.json, written by the deploy script and read by every service. */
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
    external: z.object({
      UniswapV3Factory: address,
    }),
  })
  .superRefine((d, ctx) => {
    if (d.chainId !== ELYSIUM_TESTNET_ID) return;
    for (const name of TESTNET_ONLY) {
      if (d.contracts[name] === undefined) {
        ctx.addIssue({code: "custom", message: "required on testnet", path: ["contracts", name]});
      }
    }
  });

export type Deployments = z.infer<typeof deploymentsSchema>;

export interface KeeperDeployments {
  factory: Address;
  deployBlock: bigint;
}

/** Reads and checks the deployments file; it must be for `chainId`. */
export function readDeployments(file: string, chainId: number): KeeperDeployments {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Cannot read deployments file: ${(err as Error).message}`, {cause: err});
  }
  const parsed = deploymentsSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid deployments file: ${problems.join("; ")}`);
  }
  if (parsed.data.chainId !== chainId) {
    throw new Error(`Deployments file is for chain ${parsed.data.chainId}, not ${chainId}`);
  }
  return {
    factory: parsed.data.contracts.MarketFactory,
    deployBlock: BigInt(parsed.data.deployBlock),
  };
}
