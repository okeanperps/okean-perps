import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests: real contracts on a local anvil chain. Needs Foundry and contracts/out.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["test/integration/**/*.int.test.ts"],
    env: { NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL: "http://127.0.0.1:8545" },
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
