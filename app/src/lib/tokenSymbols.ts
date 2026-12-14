import type { Address } from "viem";
import { ierc20MetadataAbi } from "@/generated/abis";
import { clientFor } from "./client";
import type { NetworkKey } from "./network";

/**
 * The symbols of `tokens` on `network`, by lowercase address; a token whose contract does not
 * answer is left out. The reads leave together as one batch.
 */
export async function readTokenSymbols(
  network: NetworkKey,
  tokens: readonly Address[],
): Promise<Map<string, string>> {
  const client = clientFor(network);
  const symbols = await Promise.all(
    tokens.map((token) =>
      client
        .readContract({ address: token, abi: ierc20MetadataAbi, functionName: "symbol" })
        .catch(() => null),
    ),
  );
  const found = new Map<string, string>();
  tokens.forEach((token, i) => {
    const symbol = symbols[i];
    if (typeof symbol === "string" && symbol.length > 0) found.set(token.toLowerCase(), symbol);
  });
  return found;
}

/**
 * The query that reads `tokens`' symbols on `network`, shared by every list that names markets by
 * their token, so each set of tokens is read once. A token's symbol does not change.
 */
export function tokenSymbolsQuery(network: NetworkKey, tokens: readonly Address[]) {
  const sorted = [...new Set(tokens.map((t) => t.toLowerCase() as Address))].sort();
  return {
    queryKey: ["chain", network, "tokenSymbols", sorted.join(",")],
    queryFn: () => readTokenSymbols(network, sorted),
    enabled: sorted.length > 0,
    staleTime: Infinity,
    retry: 1,
    // A list that gains a token keeps the symbols it already has while the new set is read.
    placeholderData: <T>(previous: T) => previous,
  };
}
