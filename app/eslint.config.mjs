import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "src/generated/**", "next-env.d.ts"]),
  {
    rules: {
      "no-console": "error",
      "no-debugger": "error",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "no-warning-comments": ["error", { terms: ["todo", "fixme", "xxx", "hack"] }],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "viem/chains",
              message:
                "Library chain lists hold a different chain under the Elysium name. Use src/lib/chain.ts.",
            },
            {
              name: "@wagmi/core/chains",
              message:
                "Library chain lists hold a different chain under the Elysium name. Use src/lib/chain.ts.",
            },
            {
              name: "next/link",
              message: "Use AppLink from src/components/AppLink.tsx: links do not prefetch.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["test/chain.test.ts", "src/components/AppLink.tsx"],
    rules: { "no-restricted-imports": "off" },
  },
]);
