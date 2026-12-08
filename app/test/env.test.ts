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

  it("give each demo network of a mainnet build its own indexer, each optional", async () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", "https://elysium-indexer.example");
    vi.stubEnv("NEXT_PUBLIC_ELYSIUM_DEMO_INDEXER_URL", "https://elysium-demo-indexer.example/");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL", "");
    const { envFor } = await load();
    const { indexerConfigured } = await import("@/lib/indexer");
    expect(envFor("elysium-demo").indexerUrl).toBe("https://elysium-demo-indexer.example");
    expect(envFor("elysium").indexerUrl).toBe("https://elysium-indexer.example");
    expect(envFor("robinhood-demo").indexerUrl).toBeUndefined();
    expect(indexerConfigured("elysium-demo")).toBe(true);
    expect(indexerConfigured("robinhood-demo")).toBe(false);
  });

  it("name a demo indexer's setting when its URL is wrong", async () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL", "ftp://indexer.example");
    await expect(load()).rejects.toThrow(
      "NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL must be an http(s) URL; see .env.example",
    );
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
