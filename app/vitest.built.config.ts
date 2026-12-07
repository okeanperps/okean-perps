import { defineConfig } from "vitest/config";

// Checks on the built site in out/: run after `npm run build`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/built/**/*.built.test.ts"],
  },
});
