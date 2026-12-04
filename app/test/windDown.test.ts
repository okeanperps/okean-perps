import type { Address, PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Trade } from "@/lib/indexer";
import { formatCountdown } from "@/lib/format";
import {
  closeExpiredOpen,
  findOpenAccounts,
  MAX_TRADE_PAGES,
  openAccountsFromTrades,
  windDownFrom,
} from "@/lib/windDown";
import { randomAddress, WAD } from "./fixtures";

const pages: { trades: Pick<Trade, "account" | "newSize">[]; nextCursor: string | null }[] = [];
const cursors: (string | null)[] = [];

vi.mock("@/lib/indexer", () => ({
  getMarketTradesPage: async (_market: Address, cursor: string | null) => {
    cursors.push(cursor);
    return pages[cursor === null ? 0 : Number(cursor)]!;
  },
}));

const trade = (account: Address, newSize: bigint) => ({ account, newSize: newSize.toString() });

beforeEach(() => {
  pages.length = 0;
  cursors.length = 0;
});

describe("wind-down state", () => {
  it("reads zero as not winding down", () => {
    expect(windDownFrom(0n)).toBeNull();
    expect(windDownFrom(1_900_000_000n)).toBe(1_900_000_000n);
  });

  it("opens the close of expired positions at closeExpiredOpensAt, not a second before", () => {
    expect(closeExpiredOpen(null, 2_000_000_000n)).toBe(false);
    expect(closeExpiredOpen(1_000n, 999n)).toBe(false);
    expect(closeExpiredOpen(1_000n, 1_000n)).toBe(true);
  });

  it("counts down to the second", () => {
    expect(formatCountdown(7n * 86_400n)).toBe("7 d 00 h 00 m 00 s");
    expect(formatCountdown(3_661n)).toBe("01 h 01 m 01 s");
    expect(formatCountdown(0n)).toBe("now");
  });
});

describe("openAccountsFromTrades", () => {
  it("takes each account's newest trade, newest first, and keeps those left with a position", () => {
    const [a, b, c] = [randomAddress(), randomAddress(), randomAddress()];
    const open = openAccountsFromTrades([
      trade(a, 0n), // a closed last
      trade(b, -3n * WAD),
      trade(a, 5n * WAD), // older: a was open before it closed
      trade(c, 2n * WAD),
      trade(b, 0n),
    ]);
    expect(open).toEqual([b, c]);
  });
});

describe("findOpenAccounts", () => {
  it("reads every page, then keeps only accounts the market says still hold a position", async () => {
    const [a, b, c] = [randomAddress(), randomAddress(), randomAddress()];
    pages.push(
      { trades: [trade(a, 5n * WAD), trade(b, 1n * WAD)], nextCursor: "1" },
      { trades: [trade(c, -2n * WAD), trade(a, 1n * WAD)], nextCursor: null },
    );
    // b's position is gone on chain, past what the indexer has read.
    const sizes = new Map([
      [a, 5n * WAD],
      [b, 0n],
      [c, -2n * WAD],
    ]);
    const client = {
      readContract: async ({ functionName, args }: { functionName: string; args: [Address] }) => {
        expect(functionName).toBe("positions");
        return [sizes.get(args[0])!, WAD, 0n];
      },
    } as unknown as PublicClient;
    const found = await findOpenAccounts(client, randomAddress());
    expect(cursors).toEqual([null, "1"]);
    expect(found).toEqual({ accounts: [a, c], complete: true });
  });

  it("stops after its page limit and says the list may be incomplete", async () => {
    for (let i = 0; i < MAX_TRADE_PAGES + 5; i++) {
      pages.push({ trades: [trade(randomAddress(), WAD)], nextCursor: String(i + 1) });
    }
    const client = {
      readContract: async () => [WAD, WAD, 0n],
    } as unknown as PublicClient;
    const found = await findOpenAccounts(client, randomAddress());
    expect(cursors).toHaveLength(MAX_TRADE_PAGES);
    expect(found.complete).toBe(false);
    expect(found.accounts).toHaveLength(MAX_TRADE_PAGES);
  });
});
