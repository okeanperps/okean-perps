import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { elysiumTestnet } from "./chain";

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), "not an address")
  .transform((value): Address => getAddress(value));

/**
 * Shape of deployments/99801.json, written by the deploy script and read by every service.
 * Unknown keys are rejected so nothing else, such as an account address, slips in unnoticed.
 */
export const deploymentsSchema = z
  .object({
    chainId: z.literal(elysiumTestnet.id),
    deployBlock: z.number().int().nonnegative(),
    contracts: z
      .object({
        MarketFactory: address,
        MarketDeployer: address,
        TestUSDC: address,
        TestTokenLauncher: address,
      })
      .strict(),
    external: z
      .object({
        UniswapV3Factory: address,
        UniswapV3SwapRouter: address,
        WrappedHYPE: address,
      })
      .strict(),
  })
  .strict();

export type Deployments = z.infer<typeof deploymentsSchema>;

/** Validates a parsed deployments file, with a message naming every bad field. */
export function parseDeployments(json: unknown): Deployments {
  const result = deploymentsSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`Invalid deployments file: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
