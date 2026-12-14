import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { marginSymbols, TEST_TOKEN_SYMBOLS } from "../scripts/margin-symbols.mjs";

const root = resolve(import.meta.dirname, "../..");
const deployments = (id: number) =>
  JSON.parse(readFileSync(resolve(root, `deployments/${id}.json`), "utf8"));

describe("each chain's margin token symbol at build", () => {
  it("is each test token's symbol, as its contract returns it", () => {
    const source = (name: string) =>
      readFileSync(resolve(root, `contracts/src/test-tokens/${name}.sol`), "utf8");
    expect(TEST_TOKEN_SYMBOLS).toEqual({ TestUSDC: "tUSDC", TestUSDG: "tUSDG" });
    expect(source("TestUSDC")).toContain('ERC20("Test USD Coin", "tUSDC")');
    expect(source("TestUSDG")).toMatch(/function symbol\(\)[^}]*return "tUSDG";/);
  });

  it("names the demo chains' test tokens from their deployments files", () => {
    const symbols = marginSymbols(
      { 46630: deployments(46630), 99801: deployments(99801), 4663: deployments(4663) },
      {},
    );
    expect(symbols).toEqual({ 46630: "tUSDG", 99801: "tUSDC" });
  });

  it("prefers what the build read from the chain, and skips empty reads", () => {
    const symbols = marginSymbols(
      { 46630: deployments(46630), 4663: deployments(4663), 99901: deployments(99901) },
      { 4663: "USDG", 99901: "", 46630: "tUSDG" },
    );
    expect(symbols).toEqual({ 46630: "tUSDG", 4663: "USDG" });
  });
});
