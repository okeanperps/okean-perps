// @vitest-environment node
import {
  createPublicClient,
  defineChain,
  InternalRpcError,
  UnknownRpcError,
  UserRejectedRequestError,
  type PublicClient,
} from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORKS } from "@/lib/network";
import {
  isRateLimited,
  isTransientRpcError,
  isWorthRetrying,
  Pacer,
  retryWait,
  rpcTransport,
} from "@/lib/rpc";

const chain = defineChain({
  id: 99801,
  name: "Test chain",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.test.invalid"] } },
});

const RATE_LIMITED = {
  code: -32017,
  message: "Rate Limit Exceeded. Please get an api key to increase your rate limit.",
};

/** A fake RPC: answers each JSON-RPC call with `answer`, and records each request's calls. */
function fakeRpc(answer: (method: string, n: number) => { result?: unknown; error?: unknown }) {
  const requests: { at: number; methods: string[] }[] = [];
  let n = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as
        { id: number; method: string } | { id: number; method: string }[];
      const calls = Array.isArray(body) ? body : [body];
      requests.push({ at: Date.now(), methods: calls.map((c) => c.method) });
      const replies = calls.map((c) => ({ jsonrpc: "2.0", id: c.id, ...answer(c.method, n++) }));
      return new Response(JSON.stringify(Array.isArray(body) ? replies : replies[0]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return requests;
}

const holder = (i: number) => `0x${(i + 1).toString(16).padStart(40, "0")}` as const;

const fast = { retries: 4, firstWaitMs: 5, maxWaitMs: 20 };

function client(pace: { calls: number; everyMs: number } | null, url: string): PublicClient {
  return createPublicClient({ chain, transport: rpcTransport(url, pace, fast) });
}

afterEach(() => vi.unstubAllGlobals());

describe("the RPC transport", () => {
  it("tries a call refused for the rate again, inside a 200 answer, until it is answered", async () => {
    const requests = fakeRpc((_m, n) => (n < 2 ? { error: RATE_LIMITED } : { result: "0x10" }));
    expect(await client(null, "https://a.test.invalid").getBlockNumber()).toBe(16n);
    expect(requests).toHaveLength(3);
  });

  it("gives up after its retries", async () => {
    const requests = fakeRpc(() => ({ error: RATE_LIMITED }));
    await expect(client(null, "https://b.test.invalid").getBlockNumber()).rejects.toThrow(
      /Rate Limit Exceeded/,
    );
    expect(requests).toHaveLength(1 + fast.retries);
  });

  it("never tries a reverted call again: the chain answered", async () => {
    const requests = fakeRpc(() => ({ error: { code: 3, message: "execution reverted" } }));
    await expect(
      client(null, "https://c.test.invalid").call({
        to: "0x0000000000000000000000000000000000000001",
      }),
    ).rejects.toThrow();
    expect(requests).toHaveLength(1);
  });

  it("sends a paced RPC's calls a few at a time, spread out, never more at once", async () => {
    const requests = fakeRpc(() => ({ result: "0x1" }));
    const paced = client({ calls: 3, everyMs: 60 }, "https://d.test.invalid");
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => paced.getBalance({ address: holder(i) })),
    );
    // Eight calls made together: three, three, then two, each group in one request.
    expect(requests.map((r) => r.methods.length)).toEqual([3, 3, 2]);
    for (let i = 1; i < requests.length; i++) {
      // The pace holds when calls are let through; each request then leaves on the batch's own
      // timer, which the system may run a few milliseconds late.
      expect(requests[i]!.at - requests[i - 1]!.at).toBeGreaterThanOrEqual(40);
    }
  });

  it("shares one pace between every client of the same RPC", async () => {
    const requests = fakeRpc(() => ({ result: "0x1" }));
    const url = "https://e.test.invalid";
    const a = client({ calls: 2, everyMs: 40 }, url);
    const b = client({ calls: 2, everyMs: 40 }, url);
    await Promise.all([0, 1, 2, 3].map((i) => (i < 2 ? a : b).getBalance({ address: holder(i) })));
    expect(requests.map((r) => r.methods.length)).toEqual([2, 2]);
  });
});

describe("what is worth another try", () => {
  it("is a refusal for the rate, a timeout or a failed request, not an answer", () => {
    expect(isRateLimited({ cause: RATE_LIMITED })).toBe(true);
    expect(isRateLimited({ name: "HttpRequestError", status: 429 })).toBe(true);
    expect(isWorthRetrying({ name: "TimeoutError" })).toBe(true);
    expect(isWorthRetrying({ name: "HttpRequestError", status: undefined })).toBe(true);
    expect(isWorthRetrying({ name: "HttpRequestError", status: 503 })).toBe(true);
    expect(isWorthRetrying({ name: "HttpRequestError", status: 400 })).toBe(false);
    expect(isWorthRetrying({ code: 3, message: "execution reverted" })).toBe(false);
  });

  it("waits longer each time, up to the longest wait", () => {
    const options = { retries: 5, firstWaitMs: 500, maxWaitMs: 8_000 };
    expect(retryWait(0, options)).toBeGreaterThanOrEqual(500);
    expect(retryWait(0, options)).toBeLessThanOrEqual(625);
    expect(retryWait(2, options)).toBeGreaterThanOrEqual(2_000);
    expect(retryWait(10, options)).toBeLessThanOrEqual(10_000);
  });

  it("lets calls through no faster than the pace", async () => {
    const pacer = new Pacer({ calls: 2, everyMs: 50 });
    const at: number[] = [];
    const start = Date.now();
    await Promise.all(
      Array.from({ length: 5 }, () => pacer.take().then(() => at.push(Date.now() - start))),
    );
    expect(at.filter((t) => t < 40)).toHaveLength(2);
    expect(at.filter((t) => t >= 45)).toHaveLength(3);
  });
});

describe("the wallet's turn on a paced RPC", () => {
  it("keeps the page's next calls back while the wallet sends a transaction", async () => {
    const pacer = new Pacer({ calls: 3, everyMs: 20 });
    await pacer.take();
    const start = Date.now();
    pacer.hold(150);
    await pacer.take();
    expect(Date.now() - start).toBeGreaterThanOrEqual(140);
  });

  it("tries a wallet request again when the RPC behind it refused it, never when declined", () => {
    // Elysium's refusal, as a wallet passes it on: viem names it an unknown RPC error.
    const refusal = new UnknownRpcError(
      Object.assign(new Error("Rate Limit Exceeded"), RATE_LIMITED),
    );
    expect(isTransientRpcError(refusal)).toBe(true);
    expect(isTransientRpcError(new InternalRpcError(new Error("upstream failed")))).toBe(true);
    expect(isTransientRpcError({ name: "TimeoutError" })).toBe(true);
    expect(isTransientRpcError(new UserRejectedRequestError(new Error("declined")))).toBe(false);
    expect(isTransientRpcError(new InternalRpcError(new Error("execution reverted")))).toBe(false);
    expect(isTransientRpcError(new Error("something else"))).toBe(false);
  });
});

describe("each network's pace", () => {
  it("sends Elysium's RPCs at most three calls at a time, and leaves Robinhood Chain's alone", () => {
    for (const key of ["elysium-testnet", "elysium", "elysium-demo"] as const) {
      expect(NETWORKS[key].RPC_PACE).toEqual({ calls: 3, everyMs: 750 });
    }
    expect(NETWORKS.robinhood.RPC_PACE).toBeNull();
    expect(NETWORKS["robinhood-demo"].RPC_PACE).toBeNull();
  });
});
