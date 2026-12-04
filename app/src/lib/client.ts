import { createPublicClient, http, type PublicClient } from "viem";
import { elysium } from "./chain";

/**
 * Read client for Elysium testnet. Calls made together go out as one JSON-RPC batch, which needs
 * no helper contract on chain.
 */
export const publicClient: PublicClient = createPublicClient({
  chain: elysium,
  transport: http(undefined, { batch: { wait: 16 } }),
});
