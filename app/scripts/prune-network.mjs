// Runs after `next build`. Test tools exist on testnet only, so a mainnet build drops the test
// tokens route from the static output: the host then answers it with its 404 page.
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const TESTNET_ONLY_ROUTES = ["test-tokens"];

const network = process.env.NEXT_PUBLIC_NETWORK || "testnet";
if (network === "mainnet") {
  const out = resolve(import.meta.dirname, "../out");
  for (const route of TESTNET_ONLY_ROUTES) {
    const dir = resolve(out, route);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true });
      process.stdout.write(`Mainnet build: removed /${route}/ from the static output.\n`);
    }
  }
}
