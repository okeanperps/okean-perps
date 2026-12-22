import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {loadConfig} from "../../src/config.js";
import {createContext} from "../../src/context.js";
import {Keeper} from "../../src/keeper.js";
import {createLogger} from "../../src/log.js";
import {newMarket} from "../../src/markets.js";
import {randomAddress} from "../random.js";

/** A keeper with one market still to scan, over an RPC that refuses event reads as rate-limited. */
function setup(refusals: number) {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>)});
  let left = refusals;
  let reads = 0;
  const publicClient = {
    getBlockNumber: () => Promise.resolve(100n),
    getContractEvents: () => {
      reads++;
      if (left-- > 0) return Promise.reject(new Error("RPC Request failed. Rate Limit Exceeded"));
      return Promise.resolve([]);
    },
  };
  const {config} = loadConfig({
    RPC_URL: "https://rpc.example.com",
    MAX_FEE_GWEI: "1",
    CHAIN_ID: "99801",
    KEEPER_PRIVATE_KEY: generatePrivateKey(),
    LOG_RANGE: "50",
  });
  const ctx = createContext(publicClient as never, {} as never, config, log);
  let now = 1_000_000;
  const keeper = new Keeper(ctx, randomAddress(), 1n, undefined, {pauseMs: 0, now: () => now});
  keeper.markets.push(newMarket(randomAddress(), 1n));
  return {keeper, lines, reads: () => reads, advance: (ms: number) => (now += ms)};
}

describe("background scan on a rate-limited RPC", () => {
  it("backs off, doubling, without a market error, and goes on once the RPC answers", async () => {
    const t = setup(2);
    const end = () => Date.now() + 60_000;
    await t.keeper.scanUntil(end());
    expect(t.lines.map((l) => [l.event, l.delayMs])).toEqual([["scan_backoff", 2000]]);
    // Inside the backoff nothing is asked.
    await t.keeper.scanUntil(end());
    expect(t.reads()).toBe(1);
    t.advance(2000);
    await t.keeper.scanUntil(end());
    expect(t.lines.at(-1)).toMatchObject({event: "scan_backoff", delayMs: 4000});
    t.advance(4000);
    await t.keeper.scanUntil(end());
    expect(t.keeper.scanning()).toBe(false);
    expect(t.lines.filter((l) => l.event === "market_error" || l.event === "market_scan_error")).toEqual([]);
    expect(t.lines.at(-1)).toMatchObject({event: "market_scan_done", block: "100"});
  });
});
