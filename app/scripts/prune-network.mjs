// Runs after `next build`. Test tools exist on testnet only, so a mainnet build drops the test
// tokens route from the static output: the host then answers it with its 404 page. A testnet
// build is kept out of search results, so it drops the sitemap.
//
// The network is read the way `next build` reads it, from the environment and the app's .env
// files, so a network set in .env.production.local prunes as the build it compiled.
import { existsSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const TESTNET_ONLY_ROUTES = ["test-tokens"];

/**
 * The build's network: NEXT_PUBLIC_NETWORK from the environment or, as `next build` loads them,
 * the .env files in `appDir` (the environment wins). Testnet when unset.
 */
export function buildNetwork(appDir = APP) {
  nextEnv.loadEnvConfig(
    appDir,
    false,
    {
      info: () => {},
      error: (...lines) => process.stderr.write(`${lines.join(" ")}\n`),
    },
    true,
  );
  return process.env.NEXT_PUBLIC_NETWORK || "testnet";
}

/** Removes from `outDir` what a `network` build does not serve; returns the paths removed. */
export function prune(network, outDir) {
  const removed = [];
  if (network !== "mainnet") {
    const sitemap = resolve(outDir, "sitemap.xml");
    if (existsSync(sitemap)) {
      rmSync(sitemap);
      removed.push("/sitemap.xml");
      process.stdout.write("Testnet build: removed /sitemap.xml from the static output.\n");
    }
  } else {
    for (const route of TESTNET_ONLY_ROUTES) {
      const dir = resolve(outDir, route);
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true });
        removed.push(`/${route}/`);
        process.stdout.write(`Mainnet build: removed /${route}/ from the static output.\n`);
      }
    }
  }
  return removed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prune(buildNetwork(), resolve(APP, "out"));
}
