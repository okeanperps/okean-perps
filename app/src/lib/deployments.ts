import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { DEFAULT_NETWORK, NETWORKS, type NetworkKey } from "./network";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value): Address => getAddress(value));

/**
 * Keys that exist on testnet only: test tokens, and the swap router and wrapped HYPE used by the
 * testnet's own Uniswap v3 deployment. A testnet build requires them; a mainnet file lists only
 * the factory, the deployer and the official v3 factory, and a mainnet build never reads them.
 */
export const TESTNET_ONLY_KEYS = [
  ["contracts", "TestUSDC"],
  ["contracts", "TestTokenLauncher"],
  ["external", "UniswapV3SwapRouter"],
  ["external", "WrappedHYPE"],
] as const;

/**
 * Shape of deployments/<chainId>.json for `network`, written by the deploy script and read by every
 * service. The chain ID must be that network's, and the testnet-only keys are required on testnet.
 * Unknown keys are rejected so nothing else, such as an account address, slips in unnoticed.
 */
export function deploymentsSchema(network: NetworkKey) {
  const { CHAIN_ID, IS_TESTNET } = NETWORKS[network];
  return z
    .object({
      chainId: z.literal(CHAIN_ID),
      deployBlock: z.number().int().nonnegative(),
      contracts: z
        .object({
          MarketFactory: address,
          MarketDeployer: address,
          TestUSDC: address.optional(),
          TestTokenLauncher: address.optional(),
        })
        .strict(),
      external: z
        .object({
          UniswapV3Factory: address,
          UniswapV3SwapRouter: address.optional(),
          WrappedHYPE: address.optional(),
        })
        .strict(),
    })
    .strict()
    .superRefine((file, ctx) => {
      if (!IS_TESTNET) return;
      for (const [group, key] of TESTNET_ONLY_KEYS) {
        if ((file[group] as Record<string, unknown>)[key] === undefined) {
          ctx.addIssue({
            code: "custom",
            path: [group, key],
            message: `${key} is required on testnet`,
          });
        }
      }
    });
}

export type Deployments = z.infer<ReturnType<typeof deploymentsSchema>>;

/** Each network's deployments, null for a network not deployed yet. */
export type DeploymentsByNetwork = Partial<Record<NetworkKey, Deployments | null>>;

/**
 * Validates a parsed deployments file for `network` (the build's default network unless named),
 * with a message naming every bad field.
 */
export function parseDeployments(
  json: unknown,
  network: NetworkKey = DEFAULT_NETWORK,
): Deployments {
  const result = deploymentsSchema(network).safeParse(json);
  if (!result.success) {
    throw new Error(`Invalid deployments file: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
