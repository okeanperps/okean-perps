import { createPublicClient, http, type PublicClient } from "viem";
import { chainFor } from "./chain";
import type { NetworkKey } from "./network";

const clients = new Map<NetworkKey, PublicClient>();

/**
 * Read client for `key`'s chain, made once. Calls made together go out as one JSON-RPC batch,
 * which needs no helper contract on chain.
 */
export function clientFor(key: NetworkKey): PublicClient {
  let client = clients.get(key);
  if (!client) {
    client = createPublicClient({
      chain: chainFor(key),
      transport: http(undefined, { batch: { wait: 16 } }),
    });
    clients.set(key, client);
  }
  return client;
}
