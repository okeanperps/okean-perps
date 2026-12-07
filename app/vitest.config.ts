import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    exclude: ["test/integration/**", "test/built/**", "node_modules/**"],
    setupFiles: ["test/setup.ts"],
    // Rendering the whole landing page in jsdom can pass 5 s when every file runs in parallel.
    testTimeout: 15_000,
    env: { NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL: "http://127.0.0.1:8545" },
  },
});
