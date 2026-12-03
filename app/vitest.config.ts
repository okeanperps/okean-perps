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
    exclude: ["test/integration/**", "node_modules/**"],
    setupFiles: ["test/setup.ts"],
    env: { NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL: "http://127.0.0.1:8545" },
  },
});
