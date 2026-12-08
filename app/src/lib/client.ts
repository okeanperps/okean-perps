import { createPublicClient, type PublicClient } from "viem";
import { chainFor } from "./chain";
import type { NetworkKey } from "./network";
import { transportFor } from "./rpc";

const clients = new Map<NetworkKey, PublicClient>();

/**
 * Read client for `key`'s chain, made once. Calls made together go out as one JSON-RPC batch,
 * spread out and tried again as the network's RPC needs (see ./rpc).
 */
export function clientFor(key: NetworkKey): PublicClient {
  let client = clients.get(key);
  if (!client) {
    client = createPublicClient({ chain: chainFor(key), transport: transportFor(key) });
    clients.set(key, client);
  }
  return client;
}
