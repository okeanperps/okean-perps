import { afterEach, describe, expect, it, vi } from "vitest";

async function loadIndexer(url: string) {
  vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", url);
  vi.resetModules();
  return import("@/lib/indexer");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("indexer client", () => {
  it("is off when no URL is configured", async () => {
    const indexer = await loadIndexer("");
    expect(indexer.indexerConfigured()).toBe(false);
    await expect(indexer.getIndexedMarkets()).rejects.toBeInstanceOf(
      indexer.IndexerUnavailableError,
    );
  });

  it("reads /v1 routes under the configured URL", async () => {
    const indexer = await loadIndexer("http://indexer.example.com/");
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(JSON.stringify({ markets: [], indexedBlock: 7, indexedTime: 1 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await indexer.getIndexedMarkets();
    expect(result.indexedBlock).toBe(7);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://indexer.example.com/v1/markets");
  });

  it("treats an error status as unavailable", async () => {
    const indexer = await loadIndexer("http://indexer.example.com");
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
    await expect(indexer.getIndexedMarkets()).rejects.toThrow(/503/);
  });

  it("treats a network failure or an unreadable body as unavailable", async () => {
    const indexer = await loadIndexer("http://indexer.example.com");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("connection refused");
    });
    await expect(indexer.getIndexedMarkets()).rejects.toBeInstanceOf(
      indexer.IndexerUnavailableError,
    );
    vi.stubGlobal("fetch", async () => new Response("not json"));
    await expect(indexer.getIndexedMarkets()).rejects.toThrow(/unreadable/);
  });

  it("gives up after the timeout", async () => {
    const indexer = await loadIndexer("http://indexer.example.com");
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const started = Date.now();
    await expect(indexer.getIndexedMarkets()).rejects.toBeInstanceOf(
      indexer.IndexerUnavailableError,
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(indexer.INDEXER_TIMEOUT_MS - 100);
  }, 10_000);
});
