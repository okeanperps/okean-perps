import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {type Address, getAddress, isAddress} from "viem";
import type {Logger} from "./log.js";
import type {MarketState} from "./markets.js";

/**
 * The account scan's progress, kept across restarts: for each market, the last block whose
 * PositionChanged events were read and every account's position size then. It belongs to one
 * chain and one factory; a file for any other is ignored.
 */
export interface ScanCacheFile {
  version: 1;
  chainId: number;
  factory: string;
  /** When it was written, UTC (ISO 8601 with Z). */
  savedAt: string;
  markets: Record<string, {scannedTo: string; sizes: Record<string, string>}>;
}

/** One market's saved progress. */
export interface SavedScan {
  scannedTo: bigint;
  sizes: Map<Address, bigint>;
}

const VERSION = 1;
const WHOLE = /^-?\d+$/;

/**
 * The saved progress in `file`, by market (lowercase address), or undefined when the file is
 * missing, unreadable, or for another chain or factory: the scan then starts from the deploy
 * block. Never throws.
 */
export function loadScanCache(
  file: string,
  chainId: number,
  factory: Address,
  log: Logger,
): Map<string, SavedScan> | undefined {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    log.info("scan_cache_missing", {});
    return undefined;
  }
  const ignore = (reason: string) => {
    log.warn("scan_cache_ignored", {reason});
    return undefined;
  };
  let parsed: ScanCacheFile;
  try {
    parsed = JSON.parse(raw) as ScanCacheFile;
  } catch {
    return ignore("not JSON");
  }
  if (parsed.version !== VERSION) return ignore(`version ${String(parsed.version)}`);
  if (parsed.chainId !== chainId) return ignore(`for chain ${String(parsed.chainId)}`);
  if (String(parsed.factory).toLowerCase() !== factory.toLowerCase()) return ignore("for another factory");

  const out = new Map<string, SavedScan>();
  for (const [market, entry] of Object.entries(parsed.markets ?? {})) {
    if (!isAddress(market, {strict: false}) || !WHOLE.test(String(entry?.scannedTo))) {
      return ignore("malformed market entry");
    }
    const sizes = new Map<Address, bigint>();
    for (const [account, size] of Object.entries(entry.sizes ?? {})) {
      if (!isAddress(account, {strict: false}) || !WHOLE.test(String(size))) {
        return ignore("malformed account entry");
      }
      if (BigInt(size) !== 0n) sizes.set(getAddress(account), BigInt(size));
    }
    out.set(market.toLowerCase(), {scannedTo: BigInt(entry.scannedTo), sizes});
  }
  log.info("scan_cache_loaded", {markets: out.size, savedAt: parsed.savedAt});
  return out;
}

/**
 * Writes the markets' progress to `file` atomically: to a temporary file beside it, then renamed
 * over it, so a crash leaves the old file or the new one, never half of one.
 */
export function saveScanCache(
  file: string,
  chainId: number,
  factory: Address,
  markets: readonly MarketState[],
  now: Date = new Date(),
): void {
  const body: ScanCacheFile = {
    version: VERSION,
    chainId,
    factory: factory.toLowerCase(),
    savedAt: now.toISOString(),
    markets: {},
  };
  for (const market of markets) {
    if (market.scannedTo < market.firstBlock) continue;
    body.markets[market.address.toLowerCase()] = {
      scannedTo: market.scannedTo.toString(),
      sizes: Object.fromEntries([...market.sizes].map(([account, size]) => [account, size.toString()])),
    };
  }
  mkdirSync(dirname(file), {recursive: true});
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(body, null, 2) + "\n");
  renameSync(temp, file);
}
