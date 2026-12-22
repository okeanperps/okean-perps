import {existsSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe, expect, it} from "vitest";
import {createLogger} from "../../src/log.js";
import {newMarket} from "../../src/markets.js";
import {loadScanCache, saveScanCache} from "../../src/scanCache.js";
import {randomAddress} from "../random.js";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "okean-scan-cache-"));
  const file = join(dir, "nested", "scan.json");
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>)});
  const factory = randomAddress();
  const market = newMarket(randomAddress(), 100n);
  const alice = randomAddress();
  const bob = randomAddress();
  market.scannedTo = 5_000n;
  market.sizes.set(alice, 10n ** 18n);
  market.sizes.set(bob, -(3n * 10n ** 18n));
  return {dir, file, lines, log, factory, market, alice, bob};
}

describe("scan cache", () => {
  it("keeps each market's scanned block and accounts, written in UTC and atomically", () => {
    const t = setup();
    const unscanned = newMarket(randomAddress(), 100n);
    saveScanCache(t.file, 46630, t.factory, [t.market, unscanned], new Date(Date.UTC(2026, 11, 23, 9, 30)));
    expect(existsSync(`${t.file}.tmp`)).toBe(false);
    const body = JSON.parse(readFileSync(t.file, "utf8")) as Record<string, unknown>;
    expect(body).toMatchObject({version: 1, chainId: 46630, factory: t.factory.toLowerCase(), savedAt: "2026-12-23T09:30:00.000Z"});
    // A market with nothing read yet is left out.
    expect(Object.keys(body.markets as object)).toEqual([t.market.address.toLowerCase()]);

    const loaded = loadScanCache(t.file, 46630, t.factory, t.log);
    const saved = loaded?.get(t.market.address.toLowerCase());
    expect(saved?.scannedTo).toBe(5_000n);
    expect(saved?.sizes).toEqual(new Map([[t.alice, 10n ** 18n], [t.bob, -(3n * 10n ** 18n)]]));
    expect(t.lines.at(-1)).toMatchObject({event: "scan_cache_loaded", markets: 1});
  });

  it("ignores a file for another chain or another factory", () => {
    const t = setup();
    saveScanCache(t.file, 46630, t.factory, [t.market]);
    expect(loadScanCache(t.file, 99801, t.factory, t.log)).toBeUndefined();
    expect(loadScanCache(t.file, 46630, randomAddress(), t.log)).toBeUndefined();
    expect(t.lines.map((l) => [l.event, l.reason])).toEqual([
      ["scan_cache_ignored", "for chain 46630"],
      ["scan_cache_ignored", "for another factory"],
    ]);
  });

  it("starts from the deploy block when the file is missing or damaged, without throwing", () => {
    const t = setup();
    expect(loadScanCache(join(t.dir, "none.json"), 46630, t.factory, t.log)).toBeUndefined();
    writeFileSync(join(t.dir, "bad.json"), "{not json");
    expect(loadScanCache(join(t.dir, "bad.json"), 46630, t.factory, t.log)).toBeUndefined();
    const wrong = {version: 1, chainId: 46630, factory: t.factory, savedAt: "", markets: {nope: {scannedTo: "x", sizes: {}}}};
    writeFileSync(join(t.dir, "wrong.json"), JSON.stringify(wrong));
    expect(loadScanCache(join(t.dir, "wrong.json"), 46630, t.factory, t.log)).toBeUndefined();
    expect(t.lines.map((l) => l.event)).toEqual(["scan_cache_missing", "scan_cache_ignored", "scan_cache_ignored"]);
  });
});
