import { z } from "zod";
import { DEFAULT_RPC_URL, IS_TESTNET } from "./network";

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
// Each network has its own RPC variable, so a testnet RPC can never be used for mainnet.
const rpcVariable = IS_TESTNET
  ? "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL"
  : "NEXT_PUBLIC_ELYSIUM_RPC_URL";
const raw = {
  rpcUrl:
    (IS_TESTNET
      ? process.env.NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL
      : process.env.NEXT_PUBLIC_ELYSIUM_RPC_URL) || DEFAULT_RPC_URL,
  indexerUrl: process.env.NEXT_PUBLIC_INDEXER_URL || undefined,
};

const httpUrl = (name: string) =>
  z.url({
    protocol: /^https?$/,
    error: `${name} must be an http(s) URL; see .env.example`,
  });

const schema = z.object({
  rpcUrl: httpUrl(rpcVariable),
  // Optional: without an indexer, history and 24 h figures are hidden and the rest still works.
  indexerUrl: httpUrl("NEXT_PUBLIC_INDEXER_URL")
    .transform((url) => url.replace(/\/+$/, ""))
    .optional(),
});

export const env = schema.parse(raw);
