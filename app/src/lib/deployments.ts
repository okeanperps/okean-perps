import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { DEFAULT_NETWORK, NETWORKS, type NetworkKey } from "./network";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value): Address => getAddress(value));

/**
 * Keys that exist on Elysium testnet only: its test dollar token (tUSDC) and test-token launcher,
 * and the swap router and wrapped HYPE used by the testnet's own Uniswap v3 deployment. A testnet
 * file requires them; a mainnet file lists only the factory, the deployer and the official v3
 * factory, and nothing reads them for a mainnet network.
 */
export const TESTNET_ONLY_KEYS = [
  ["contracts", "TestUSDC"],
  ["contracts", "TestTokenLauncher"],
  ["external", "UniswapV3SwapRouter"],
  ["external", "WrappedHYPE"],
] as const;

/** Robinhood Chain testnet's: the same, with tUSDG and wrapped ETH. */
export const ROBINHOOD_TESTNET_ONLY_KEYS = [
  ["contracts", "TestUSDG"],
  ["contracts", "TestTokenLauncher"],
  ["external", "UniswapV3SwapRouter"],
  ["external", "WrappedETH"],
] as const;

/** The testnet-only keys a file for chain `chainId` must have; none for a mainnet chain. */
function testnetOnlyKeys(chainId: number, isTestnet: boolean) {
  if (!isTestnet) return [];
  return chainId === 46630 ? ROBINHOOD_TESTNET_ONLY_KEYS : TESTNET_ONLY_KEYS;
}

/**
 * Shape of deployments/<chainId>.json for `network`, written by the deploy script and read by every
 * service. The chain ID must be that network's, and the testnet-only keys are required on testnet.
 * Unknown keys are rejected so nothing else, such as an account address, slips in unnoticed.
 */
export function deploymentsSchema(network: NetworkKey) {
  const { CHAIN_ID, IS_TESTNET } = NETWORKS[network];
  const required = testnetOnlyKeys(CHAIN_ID, IS_TESTNET);
  return z
    .object({
      chainId: z.literal(CHAIN_ID),
      deployBlock: z.number().int().nonnegative(),
      contracts: z
        .object({
          MarketFactory: address,
          MarketDeployer: address,
          TestUSDC: address.optional(),
          TestUSDG: address.optional(),
          TestTokenLauncher: address.optional(),
          /** The quantum account factory, on the chains that have one (the testnets for now). */
          QuantumAccountFactory: address.optional(),
          /** The rune launcher, on a testnet once it is deployed. */
          RuneLauncher: address.optional(),
        })
        .strict(),
      external: z
        .object({
          UniswapV3Factory: address,
          UniswapV3SwapRouter: address.optional(),
          WrappedHYPE: address.optional(),
          WrappedETH: address.optional(),
        })
        .strict(),
    })
    .strict()
    .superRefine((file, ctx) => {
      for (const [group, key] of required) {
        if ((file[group] as Record<string, unknown>)[key] === undefined) {
          ctx.addIssue({
            code: "custom",
            path: [group, key],
            message: `${key} is required on testnet`,
          });
        }
      }
      // Quantum accounts are open on the test networks only, for now.
      if (!IS_TESTNET && file.contracts.QuantumAccountFactory !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["contracts", "QuantumAccountFactory"],
          message: "QuantumAccountFactory is for testnets only",
        });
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

/** A testnet deployment's test dollar token, with its faucet: tUSDC or tUSDG. Null on mainnet. */
export function testDollarOf(deployments: Deployments): Address | null {
  return deployments.contracts.TestUSDC ?? deployments.contracts.TestUSDG ?? null;
}
