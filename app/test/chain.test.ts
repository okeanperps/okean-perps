import { elysiumTestnet as libraryChain } from "viem/chains";
import { describe, expect, it } from "vitest";
import { elysiumTestnet } from "@/lib/chain";

describe("elysiumTestnet", () => {
  it("is chain 99801 with HYPE for gas", () => {
    expect(elysiumTestnet.id).toBe(99801);
    expect(elysiumTestnet.nativeCurrency).toEqual({ name: "HYPE", symbol: "HYPE", decimals: 18 });
    expect(elysiumTestnet.testnet).toBe(true);
  });

  it("takes its RPC from the environment", () => {
    expect(elysiumTestnet.rpcUrls.default.http).toEqual(["http://127.0.0.1:8545"]);
  });

  it("is not the library chain that shares the name", () => {
    expect(libraryChain.id).not.toBe(elysiumTestnet.id);
    expect(libraryChain.nativeCurrency.symbol).not.toBe("HYPE");
  });
});
