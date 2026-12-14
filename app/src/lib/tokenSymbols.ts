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
