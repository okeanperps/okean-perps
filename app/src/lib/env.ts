import { z } from "zod";

// Next.js inlines NEXT_PUBLIC_ values at build time only when they are read by their full name.
const raw = {
  rpcUrl: process.env.NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL,
};

const schema = z.object({
  rpcUrl: z.url({
    protocol: /^https?$/,
    error:
      "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL must be an http(s) URL; copy .env.example to .env.local",
  }),
});

export const env = schema.parse(raw);
