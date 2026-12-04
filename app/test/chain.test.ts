import { elysiumTestnet as libraryChain } from "viem/chains";
import { describe, expect, it } from "vitest";
import { elysium } from "@/lib/chain";

describe("elysium", () => {
  it("is chain 99801 with HYPE for gas", () => {
    expect(elysium.id).toBe(99801);
    expect(elysium.nativeCurrency).toEqual({ name: "HYPE", symbol: "HYPE", decimals: 18 });
    expect(elysium.testnet).toBe(true);
  });

  it("takes its RPC from the environment", () => {
    expect(elysium.rpcUrls.default.http).toEqual(["http://127.0.0.1:8545"]);
  });

  it("is not the library chain that shares the name", () => {
    expect(libraryChain.id).not.toBe(elysium.id);
    expect(libraryChain.nativeCurrency.symbol).not.toBe("HYPE");
  });
});
