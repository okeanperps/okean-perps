import { beforeEach, describe, expect, it, vi } from "vitest";

const indexer = vi.hoisted(() => ({
  configured: true,
  answer: null as unknown,
  fail: false,
  calls: [] as string[],
}));
const chain = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@/lib/indexer", () => ({
  indexerConfigured: () => indexer.configured,
  getRunes: (_signal: AbortSignal, network: string) => {
    indexer.calls.push(network);
    return indexer.fail ? Promise.reject(new Error("down")) : Promise.resolve(indexer.answer);
  },
}));
vi.mock("@/lib/client", () => ({ clientFor: (network: string) => ({ network }) }));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => ({ address: undefined }) }));
vi.mock("@/lib/runeRead", async (original) => ({
  ...(await original<typeof import("@/lib/runeRead")>()),
  readRunesFromChain: (client: { network: string }) => {
    chain.calls.push(client.network);
    return Promise.resolve([]);
  },
}));

import { readNetworkRunes } from "@/hooks/useRunes";
import type { IndexedRune } from "@/lib/indexer";
import { randomAddress } from "./fixtures";

const launcher = randomAddress();
const signal = new AbortController().signal;

const view: IndexedRune = {
  id: 2,
  name: "OKEAN•PERPS",
  symbol: "OKP",
  token: randomAddress(),
  pool: randomAddress(),
  etcher: randomAddress(),
  terms: {
    amountPerMint: "1",
    mintPrice: "1",
    mintCap: "3",
    mintStart: 0,
    mintEnd: 9,
    premineBps: 0,
    maxMintsPerWallet: "0",
  },
  mints: "3",
  minters: 1,
  status: "mintedOut",
  opensAt: null,
  market: null,
  etched: { block: 1, time: 1, txHash: `0x${"11".repeat(32)}`, logIndex: 0 },
};

beforeEach(() => {
  indexer.configured = true;
  indexer.fail = false;
  indexer.answer = { launcher, runes: [view], next: null, indexedBlock: 1, indexedTime: 1 };
  indexer.calls.length = 0;
  chain.calls.length = 0;
});

describe("reading a network's runes", () => {
  it("takes them from the network's indexer", async () => {
    const runes = await readNetworkRunes("robinhood-demo", launcher, signal);
    expect(runes.map((r) => [r.id, r.name, r.status.kind])).toEqual([
      [2n, "OKEAN•PERPS", "mintedOut"],
    ]);
    expect(indexer.calls).toEqual(["robinhood-demo"]);
    expect(chain.calls).toEqual([]);
  });

  it("reads the launcher itself when the indexer does not answer, or there is none", async () => {
    indexer.fail = true;
    await readNetworkRunes("robinhood-demo", launcher, signal);
    indexer.configured = false;
    await readNetworkRunes("elysium-demo", launcher, signal);
    expect(chain.calls).toEqual(["robinhood-demo", "elysium-demo"]);
    expect(indexer.calls).toEqual(["robinhood-demo"]);
  });
});
