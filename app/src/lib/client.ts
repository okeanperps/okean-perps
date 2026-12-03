import { createPublicClient, http, type PublicClient } from "viem";
import { elysiumTestnet } from "./chain";

/**
 * Read client for Elysium testnet. Calls made together go out as one JSON-RPC batch, which needs
 * no helper contract on chain.
 */
export const publicClient: PublicClient = createPublicClient({
  chain: elysiumTestnet,
  transport: http(undefined, { batch: { wait: 16 } }),
});
