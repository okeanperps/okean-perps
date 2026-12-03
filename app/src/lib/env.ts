import { z } from "zod";

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
const raw = {
  rpcUrl: process.env.NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL,
  indexerUrl: process.env.NEXT_PUBLIC_INDEXER_URL || undefined,
};

const httpUrl = (name: string) =>
  z.url({
    protocol: /^https?$/,
    error: `${name} must be an http(s) URL; see .env.example`,
  });

const schema = z.object({
  rpcUrl: httpUrl("NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL"),
  // Optional: without an indexer, history and 24 h figures are hidden and the rest still works.
  indexerUrl: httpUrl("NEXT_PUBLIC_INDEXER_URL")
    .transform((url) => url.replace(/\/+$/, ""))
    .optional(),
});

export const env = schema.parse(raw);
