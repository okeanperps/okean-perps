import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load() {
  return import("@/lib/env");
}

describe("the build's RPC and indexer settings", () => {
  it("default the RPC and leave the indexer out when unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL", "");
    vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", "");
    const { envFor } = await load();
    expect(envFor("elysium-testnet")).toEqual({
      rpcUrl: "https://testnet-rpc.elysium.kinetiq.xyz",
      indexerUrl: undefined,
    });
  });

  it("take an indexer URL without its trailing slashes", async () => {
    vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", "https://indexer.example/");
    const { envFor } = await load();
    expect(envFor("elysium-testnet").indexerUrl).toBe("https://indexer.example");
  });

  it("refuse anything but an http(s) URL, naming the setting", async () => {
    vi.stubEnv("NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL", "ws://node.example");
    await expect(load()).rejects.toThrow(
      "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL must be an http(s) URL; see .env.example",
    );
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL", "not a url");
    await expect(load()).rejects.toThrow(/must be an http\(s\) URL/);
  });
});
