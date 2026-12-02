import {BaseError, HttpRequestError} from "viem";
import {describe, expect, it} from "vitest";
import {backoffDelay, classify, withRetry} from "../../src/retry.js";

const noWait = {attempts: 3, baseMs: 1000, maxMs: 60_000, sleep: () => Promise.resolve(), random: () => 1};

describe("backoffDelay", () => {
  it("doubles from the base and stops at the cap", () => {
    const delays = [0, 1, 2, 3, 6, 7, 20].map((a) => backoffDelay(a, 1000, 60_000, () => 1));
    expect(delays).toEqual([1000, 2000, 4000, 8000, 60_000, 60_000, 60_000]);
  });

  it("keeps jitter within half to all of the step", () => {
    expect(backoffDelay(2, 1000, 60_000, () => 0)).toBe(2000);
    expect(backoffDelay(2, 1000, 60_000, () => 0.5)).toBe(3000);
  });
});

describe("classify", () => {
  it("sorts nonce, RPC and other errors", () => {
    expect(classify(new Error("nonce too low: next nonce 5"))).toBe("nonce");
    expect(classify(new Error("replacement transaction underpriced"))).toBe("nonce");
    expect(classify(new HttpRequestError({url: "https://rpc.example.com", status: 503}))).toBe("rpc");
    expect(classify(new Error("fetch failed"))).toBe("rpc");
    expect(classify(new BaseError("something else"))).toBe("other");
  });
});

describe("withRetry", () => {
  it("retries RPC failures with backoff, then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];
    const value = await withRetry(
      () => {
        calls++;
        if (calls < 3) return Promise.reject(new Error("fetch failed"));
        return Promise.resolve("ok");
      },
      noWait,
      (_attempt, delay) => delays.push(delay),
    );
    expect(value).toBe("ok");
    expect(calls).toBe(3);
    expect(delays).toEqual([1000, 2000]);
  });

  it("gives up after the last retry", async () => {
    let calls = 0;
    await expect(
      withRetry(() => {
        calls++;
        return Promise.reject(new Error("ECONNREFUSED"));
      }, noWait),
    ).rejects.toThrow(/ECONNREFUSED/);
    expect(calls).toBe(4);
  });

  it("does not retry other errors", async () => {
    let calls = 0;
    await expect(
      withRetry(() => {
        calls++;
        return Promise.reject(new Error("execution reverted"));
      }, noWait),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
