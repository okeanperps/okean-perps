import type { Address, PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@/lib/tx", () => ({
  runeLauncherWrite: vi.fn((...args: unknown[]) => {
    sent.calls.push(["rune", ...args]);
    return Promise.resolve(`0x${"ab".repeat(32)}`);
  }),
  approveTestDollar: vi.fn((...args: unknown[]) => {
    sent.calls.push(["approve", ...args]);
    return Promise.resolve(`0x${"cd".repeat(32)}`);
  }),
}));

import type { IndexedRune } from "@/lib/indexer";
import {
  readMinRaise,
  readRunesFromChain,
  readWalletMints,
  runeFromIndexed,
  runeWrites,
} from "@/lib/runeRead";
import type { Rune } from "@/lib/runes";
import { randomAddress, USDC, WAD } from "./fixtures";

const ZERO = "0x0000000000000000000000000000000000000000";
const launcher = randomAddress();
const market = randomAddress();
const etcher = randomAddress();

const indexed = (over: Partial<IndexedRune> = {}): IndexedRune => ({
  id: 7,
  name: "OKEAN•PERPS",
  symbol: "OKP",
  token: randomAddress(),
  pool: randomAddress(),
  etcher,
  terms: {
    amountPerMint: String(10n * WAD),
    mintPrice: "10000000",
    mintCap: "2700",
    mintStart: 1_800_000_000,
    mintEnd: 1_800_259_200,
    premineBps: 500,
    maxMintsPerWallet: "0",
  },
  mints: "120",
  minters: 4,
  status: "minting",
  opensAt: null,
  market: null,
  etched: { block: 1, time: 1, txHash: `0x${"11".repeat(32)}`, logIndex: 0 },
  ...over,
});

beforeEach(() => {
  sent.calls.length = 0;
});

describe("runes from the indexer", () => {
  it("become the pages' runes, with every amount as a whole number", () => {
    expect(runeFromIndexed(indexed())).toEqual({
      id: 7n,
      name: "OKEAN•PERPS",
      symbol: "OKP",
      etcher,
      terms: {
        amountPerMint: 10n * WAD,
        mintCap: 2_700n,
        mintPrice: 10n * USDC,
        mintStart: 1_800_000_000n,
        mintEnd: 1_800_259_200n,
        premineBps: 500n,
        walletCap: 0n,
      },
      mints: 120n,
      status: { kind: "minting" },
    });
  });

  it("carry each status, with when a sealed rune's market opens and an open rune's market", () => {
    expect(runeFromIndexed(indexed({ status: "mintedOut" })).status).toEqual({ kind: "mintedOut" });
    expect(runeFromIndexed(indexed({ status: "sealed", opensAt: 1_800_400_000 })).status).toEqual({
      kind: "sealed",
      opensAt: 1_800_400_000n,
    });
    expect(runeFromIndexed(indexed({ status: "open", market })).status).toEqual({
      kind: "open",
      market,
    });
    expect(runeFromIndexed(indexed({ status: "failed" })).status).toEqual({ kind: "failed" });
  });
});

type Read = { address: Address; functionName: string; args?: readonly unknown[] };

describe("runes from the chain", () => {
  it("are read newest first, named by their token, when no indexer answers", async () => {
    const tokens = [randomAddress(), randomAddress()];
    const client = {
      readContract: ({ address, functionName, args = [] }: Read) => {
        const id = Number(args[0] as bigint);
        switch (functionName) {
          case "runeCount":
            return Promise.resolve(2n);
          case "rune":
            return Promise.resolve({
              token: tokens[id - 1],
              pool: randomAddress(),
              etcher,
              terms: {
                amountPerMint: WAD,
                mintPrice: USDC,
                mintCap: 50n,
                mintStart: 10n,
                mintEnd: 20n,
                premineBps: 0,
                maxMintsPerWallet: 5n,
              },
              minted: id === 2 ? 50n : 3n,
              sealedAt: 0n,
              creator: ZERO,
              market: id === 2 ? market : ZERO,
              usdcHeld: 0n,
              stake: 0n,
            });
          case "status":
            return Promise.resolve(id === 2 ? [3, 0n] : [0, 0n]);
          case "name":
            return Promise.resolve(address === tokens[0] ? "FIRST" : "SECOND");
          case "symbol":
            return Promise.resolve(address === tokens[0] ? "ONE" : "TWO");
          case "mintsOf":
            return Promise.resolve(4n);
          default:
            return Promise.reject(new Error(functionName));
        }
      },
    } as unknown as PublicClient;
    const runes = await readRunesFromChain(client, launcher);
    expect(runes.map((r) => [r.id, r.name, r.symbol, r.mints, r.status.kind])).toEqual([
      [2n, "SECOND", "TWO", 50n, "open"],
      [1n, "FIRST", "ONE", 3n, "minting"],
    ]);
    expect(runes[0]!.status).toEqual({ kind: "open", market });
    expect(runes[1]!.terms.walletCap).toBe(5n);
    expect(await readWalletMints(client, launcher, 1n, randomAddress())).toBe(4n);
  });

  it("work out the smallest raise from the launcher's own seed plan, with 1% to spare", async () => {
    const client = {
      readContract: ({ functionName, args = [] }: Read) => {
        if (functionName === "tierParams") {
          return Promise.resolve({ minCreatorStake: 2_000n * USDC, minMoveCost: 10_000n * USDC });
        }
        // 100,000 dollars in the pool cost 56,000 or 55,000 to move 2%, by the token's side.
        if (functionName === "seedPlan") {
          return Promise.resolve({ moveCost: args[1] === true ? 56_000n * USDC : 55_000n * USDC });
        }
        return Promise.reject(new Error(functionName));
      },
    } as unknown as PublicClient;
    // 10,000 / 55,000 of 100,000 is 18,181.82; with 1% and the stake, rounded up to a dollar.
    expect(await readMinRaise(client, launcher, randomAddress())).toBe(20_364n * USDC);
  });
});

describe("rune transactions", () => {
  const rune: Rune = {
    id: 3n,
    name: "OKEAN•PERPS",
    symbol: "OKP",
    etcher,
    terms: {
      amountPerMint: WAD,
      mintCap: 10n,
      mintPrice: 2n * USDC,
      mintStart: 0n,
      mintEnd: 1n,
      premineBps: 0n,
      walletCap: 0n,
    },
    mints: 0n,
    status: { kind: "minting" },
  };
  const testDollar = randomAddress();
  const account = randomAddress();

  it("let the launcher take a mint's cost first, then mint, on the rune's network", async () => {
    let allowance = 0n;
    const client = {
      readContract: () => Promise.resolve(allowance),
    } as unknown as PublicClient;
    const writes = runeWrites("robinhood-demo", client, launcher, testDollar, account);
    const steps = writes.mint(rune, 4n);
    expect(steps.map((s) => s.label)).toEqual(["Allow the mint payment", "Mint OKP"]);
    expect(await steps[0]!.done?.()).toBe(false);
    allowance = 8n * USDC;
    expect(await steps[0]!.done?.()).toBe(true);
    await steps[0]!.send();
    await steps[1]!.send();
    expect(sent.calls).toEqual([
      ["approve", "robinhood-demo", testDollar, launcher, 8n * USDC],
      ["rune", "robinhood-demo", launcher, "mint", [3n, 4n]],
    ]);
  });

  it("send etch with the launcher's terms, and each one-step write by the rune's id", async () => {
    const writes = runeWrites("elysium-testnet", {} as PublicClient, launcher, testDollar, account);
    await writes
      .etch({
        name: "OKEAN•PERPS",
        symbol: "OKP",
        terms: { ...rune.terms, premineBps: 250n, walletCap: 5n },
      })[0]!
      .send();
    for (const step of [writes.seal, writes.openMarket, writes.refund, writes.claimCreatorFees]) {
      await step(rune)[0]!.send();
    }
    expect(sent.calls).toEqual([
      [
        "rune",
        "elysium-testnet",
        launcher,
        "etch",
        [
          "OKEAN•PERPS",
          "OKP",
          {
            amountPerMint: WAD,
            mintPrice: 2n * USDC,
            mintCap: 10n,
            mintStart: 0n,
            mintEnd: 1n,
            premineBps: 250,
            maxMintsPerWallet: 5n,
          },
        ],
      ],
      ["rune", "elysium-testnet", launcher, "seal", [3n]],
      ["rune", "elysium-testnet", launcher, "openMarket", [3n]],
      ["rune", "elysium-testnet", launcher, "refund", [3n]],
      ["rune", "elysium-testnet", launcher, "claimCreatorFees", [3n]],
    ]);
  });
});
