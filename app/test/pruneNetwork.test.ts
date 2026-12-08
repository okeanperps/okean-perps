// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prune } from "../scripts/prune-network.mjs";

const SCRIPT = pathToFileURL(resolve(import.meta.dirname, "../scripts/prune-network.mjs")).href;

/**
 * The network the script decides for `appDir`, in a fresh process as after `next build`: NODE_ENV
 * unset, and NEXT_PUBLIC_NETWORK only if `network` is given.
 */
function buildNetwork(appDir: string, network?: string): string {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== "NODE_ENV" && k !== "NEXT_PUBLIC_NETWORK"),
  );
  if (network) env.NEXT_PUBLIC_NETWORK = network;
  const code = `const m = await import(${JSON.stringify(SCRIPT)}); process.stdout.write(m.buildNetwork(${JSON.stringify(appDir)}));`;
  // Without NODE_ENV, as in the build's own post-build step; the types expect one.
  return execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    env: env as NodeJS.ProcessEnv,
  }).toString();
}

let app: string;
let out: string;

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "prune-"));
  out = join(app, "out");
  mkdirSync(join(out, "test-tokens"), { recursive: true });
  writeFileSync(join(out, "sitemap.xml"), "<urlset/>");
  writeFileSync(join(out, "robots.txt"), "Sitemap: https://example.test/sitemap.xml\n");
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(app, { recursive: true, force: true });
});

describe("pruning the static output for the build's network", () => {
  // The build compiles as mainnet from .env.production.local; pruning must agree with it.
  it("reads the network from .env.production.local as the build does", () => {
    writeFileSync(join(app, ".env.production.local"), "NEXT_PUBLIC_NETWORK=mainnet\n");
    const network = buildNetwork(app);
    expect(network).toBe("mainnet");
    expect(prune(network, out)).toEqual(["/test-tokens/"]);
    // The sitemap that robots.txt names is kept.
    expect(existsSync(join(out, "sitemap.xml"))).toBe(true);
    expect(existsSync(join(out, "test-tokens"))).toBe(false);
  });

  it("lets the environment win over the env files, as the build does", () => {
    writeFileSync(join(app, ".env.production.local"), "NEXT_PUBLIC_NETWORK=mainnet\n");
    expect(buildNetwork(app, "testnet")).toBe("testnet");
  });

  it("prunes a testnet build, the default, to keep it out of search results", () => {
    const network = buildNetwork(app);
    expect(network).toBe("testnet");
    expect(prune(network, out)).toEqual(["/sitemap.xml"]);
    expect(existsSync(join(out, "test-tokens"))).toBe(true);
  });
});
