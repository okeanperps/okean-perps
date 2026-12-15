import { setTimeout as sleep } from "node:timers/promises";
import { BlockNotFoundError, type AbiEvent, type Address, type Hash, type PublicClient } from "viem";
import { blocksDownFrom, getBlock, getCursor, getMeta, putBlock, rollbackTo, setCursor, setMeta, type Db } from "../db/db.js";
import { marketFactoryAbi, perpMarketAbi, priceAdapterAbi, runeLauncherAbi } from "../generated/abis.js";
import type { Logger } from "../log.js";
import { buildBatch, RUNE_EVENTS, type DecodedLog } from "./decode.js";
import {
  isNoOldStateError,
  readAccountSnapshot,
  readMarketSnapshot,
  readWithdrawalWindow,
  type AccountSnapshotRow,
  type MarketSnapshotRow,
} from "./snapshots.js";
import { writeBlock, writeRuneRows, writeSnapshots } from "./write.js";

const factoryEvents = marketFactoryAbi.filter((item) => item.type === "event") as AbiEvent[];
const marketEvents = [...perpMarketAbi, ...priceAdapterAbi].filter((item) => item.type === "event") as AbiEvent[];
const runeEvents = runeLauncherAbi.filter((item) => item.type === "event" && RUNE_EVENTS.has(item.name)) as AbiEvent[];

/** Addresses per eth_getLogs call. */
const ADDRESS_CHUNK = 50;
/** Behind the head by at most this many blocks counts as live. */
const LIVE_LAG = 5n;
const MAX_BACKOFF_MS = 60_000;

export interface IndexerOptions {
  factory: Address;
  /** The rune launcher, when the chain has one: its events are indexed from its own cursor. */
  runeLauncher?: Address | undefined;
  deployBlock: bigint;
  logRangeMax: number;
  reorgDepth: number;
  snapshotIntervalS: number;
  pollIntervalMs: number;
}

export type SyncState = "syncing" | "live" | "halted";

export interface IndexerStatus {
  state: SyncState;
  headBlock: bigint | null;
}

/** The chain moved under a range while it was read; the next poll checks it again. */
class ChainMoved extends Error {}

export class Indexer {
  private range: number;
  private head: bigint | null = null;
  private halted = false;
  private lastSnapshot = 0;
  /**
   * Set once the RPC has answered that it keeps no state as old as a block it was asked about.
   * From then on, blocks more than REORG_DEPTH below the head get no state reads: the node would
   * refuse them, and each refusal costs calls that a paced or rate-limited RPC can ill afford.
   * Events are indexed all the same, and the head's state is still read every
   * SNAPSHOT_INTERVAL_S.
   */
  private noOldState = false;
  private stopped = false;
  private abort = new AbortController();
  private running: Promise<void> | null = null;
  private readonly factory: string;
  private readonly runeLauncher: string | undefined;

  constructor(
    private readonly db: Db,
    private readonly client: PublicClient,
    private readonly options: IndexerOptions,
    private readonly log: Logger,
  ) {
    this.range = options.logRangeMax;
    this.factory = options.factory.toLowerCase();
    this.runeLauncher = options.runeLauncher?.toLowerCase();
  }

  /**
   * Whether the rune launcher's events are indexed up to the main cursor, so the rune routes can
   * serve them. True on a chain without a launcher: there is nothing to index.
   */
  runesInStep(): boolean {
    if (this.runeLauncher === undefined) return true;
    if (getMeta(this.db, "rune_launcher") !== this.runeLauncher) return false;
    const runeCursor = getMeta(this.db, "rune_cursor");
    const cursor = getCursor(this.db) ?? this.options.deployBlock - 1n;
    return runeCursor !== undefined && BigInt(runeCursor) >= cursor;
  }

  status(): IndexerStatus {
    if (this.halted) return { state: "halted", headBlock: this.head };
    const cursor = getCursor(this.db);
    const caughtUp = getMeta(this.db, "caught_up") === "1";
    const live =
      caughtUp && cursor !== undefined && this.head !== null && this.head - cursor <= LIVE_LAG;
    return { state: live ? "live" : "syncing", headBlock: this.head };
  }

  start(): void {
    this.running ??= this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.abort.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    let failures = 0;
    while (!this.stopped && !this.halted) {
      try {
        await this.tick();
        failures = 0;
      } catch (error) {
        failures++;
        this.log.warn({ err: error instanceof Error ? error.message : String(error), failures }, "poll failed");
      }
      const delay = Math.min(this.options.pollIntervalMs * 2 ** Math.min(failures, 10), MAX_BACKOFF_MS);
      try {
        await sleep(delay, undefined, { signal: this.abort.signal });
      } catch {
        return;
      }
    }
  }

  /** One poll: check for a reorg, index up to the head, and refresh snapshots when due. */
  async tick(): Promise<void> {
    if (this.halted) return;
    const head = await this.client.getBlockNumber({ cacheTime: 0 });
    this.head = head;
    const before = this.options.deployBlock - 1n;
    let cursor = getCursor(this.db) ?? before;
    if (cursor > before) cursor = await this.checkCursor(cursor, head);
    if (this.halted) return;
    await this.catchUpRunes(cursor);

    // A poll that starts far behind ends at the head it saw when it started, which the chain has
    // left behind by then: only a poll that starts within one log range of the head reaches it.
    const startedNear = head - cursor <= BigInt(this.options.logRangeMax);
    while (cursor < head && !this.stopped) {
      const to = cursor + BigInt(this.range) < head ? cursor + BigInt(this.range) : head;
      cursor = await this.indexRange(cursor + 1n, to, cursor);
    }
    // After a long catch-up, the health route shows the real head again straight away.
    if (!startedNear && !this.stopped) this.head = await this.client.getBlockNumber({ cacheTime: 0 });
    if (cursor >= head && cursor > before) {
      if (startedNear && getMeta(this.db, "caught_up") !== "1") {
        setMeta(this.db, "caught_up", "1");
        this.log.info({ block: cursor.toString() }, "caught up with the chain");
      }
      if (Date.now() - this.lastSnapshot >= this.options.snapshotIntervalS * 1000) {
        await this.refreshSnapshots(cursor);
        this.lastSnapshot = Date.now();
      }
    }
  }

  private async hashAt(number: bigint): Promise<Hash | null> {
    try {
      return (await this.client.getBlock({ blockNumber: number })).hash;
    } catch (error) {
      if (error instanceof BlockNotFoundError) return null;
      throw error;
    }
  }

  /** Returns the cursor, moved back below any block the chain no longer has. */
  private async checkCursor(cursor: bigint, head: bigint): Promise<bigint> {
    const stored = getBlock(this.db, cursor);
    if (stored === undefined) return cursor;
    const onChain = head >= cursor ? await this.hashAt(cursor) : null;
    if (onChain === stored.hash) return cursor;

    this.log.warn({ block: cursor.toString(), stored: stored.hash, chain: onChain }, "reorg detected");
    const depth = this.options.reorgDepth;
    for (const block of blocksDownFrom(this.db, cursor - 1n, depth + 1)) {
      if (cursor - BigInt(block.number) > BigInt(depth)) break;
      if ((await this.hashAt(BigInt(block.number))) === block.hash) {
        rollbackTo(this.db, BigInt(block.number));
        this.log.warn({ ancestor: block.number }, "rolled back to the common ancestor");
        return BigInt(block.number);
      }
    }
    const before = this.options.deployBlock - 1n;
    if (cursor - before <= BigInt(depth)) {
      rollbackTo(this.db, before);
      this.log.warn({ ancestor: before.toString() }, "rolled back to the deploy block");
      return before;
    }
    this.halted = true;
    this.log.error({ block: cursor.toString(), depth }, "reorg deeper than the reorg depth: indexing halted");
    return cursor;
  }

  /**
   * Brings the rune launcher's events up to `cursor` from its own cursor. A launcher listed in
   * the deployments file after the rest was indexed is read from the deploy block this way, with
   * no rebuild; a different launcher starts its rows again. Only the launcher's logs are read.
   */
  private async catchUpRunes(cursor: bigint): Promise<void> {
    const launcher = this.runeLauncher;
    if (launcher === undefined) return;
    const before = this.options.deployBlock - 1n;
    if (getMeta(this.db, "rune_launcher") !== launcher) {
      this.db.transaction(() => {
        this.db.exec("DELETE FROM runes; DELETE FROM rune_events;");
        setMeta(this.db, "rune_launcher", launcher);
        setMeta(this.db, "rune_cursor", before.toString());
      })();
      this.log.info({ launcher }, "indexing the rune launcher's events from the deploy block");
    }
    let runeCursor = BigInt(getMeta(this.db, "rune_cursor") ?? before.toString());
    while (runeCursor < cursor && !this.stopped) {
      const from = runeCursor + 1n;
      const to = runeCursor + BigInt(this.range) < cursor ? runeCursor + BigInt(this.range) : cursor;
      let logs: DecodedLog[];
      try {
        logs = await this.fetchRuneLogs(from, to);
      } catch (error) {
        if (to === from) throw error;
        this.range = Math.max(1, Math.floor(Number(to - from + 1n) / 2));
        continue;
      }
      const numbers = [...new Set(logs.map((log) => log.blockNumber))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const headers = await Promise.all(numbers.map((blockNumber) => this.client.getBlock({ blockNumber })));
      this.db.transaction(() => {
        for (const [i, number] of numbers.entries()) {
          const header = headers[i];
          if (header === undefined) throw new ChainMoved(`block ${number} missing`);
          const batch = buildBatch(
            { number, hash: header.hash, parentHash: header.parentHash, time: Number(header.timestamp) },
            logs.filter((log) => log.blockNumber === number),
            this.factory,
            new Map(),
            launcher,
          );
          writeRuneRows(this.db, batch);
        }
        setMeta(this.db, "rune_cursor", to.toString());
      })();
      runeCursor = to;
      this.range = Math.min(this.options.logRangeMax, this.range * 2);
    }
  }

  private async fetchRuneLogs(from: bigint, to: bigint): Promise<DecodedLog[]> {
    if (this.runeLauncher === undefined) return [];
    const logs = await this.client.getLogs({
      address: this.runeLauncher as Address,
      events: runeEvents,
      fromBlock: from,
      toBlock: to,
      strict: true,
    });
    return logs.map((log) => ({
      address: log.address,
      blockNumber: log.blockNumber,
      blockHash: log.blockHash,
      transactionHash: log.transactionHash,
      logIndex: log.logIndex,
      eventName: log.eventName,
      args: log.args as Record<string, unknown>,
    }));
  }

  private async fetchLogs(from: bigint, to: bigint, withRunes: boolean): Promise<DecodedLog[]> {
    const factoryLogs = await this.client.getLogs({
      address: this.options.factory,
      events: factoryEvents,
      fromBlock: from,
      toBlock: to,
      strict: true,
    });

    const rows = this.db
      .prepare<[], { address: string; adapter: string }>("SELECT address, adapter FROM markets")
      .all();
    const watched = new Set<string>();
    for (const row of rows) watched.add(row.address).add(row.adapter);
    for (const log of factoryLogs) {
      if (log.eventName === "MarketCreated") {
        const args = log.args as { market: Address; adapter: Address };
        watched.add(args.market.toLowerCase()).add(args.adapter.toLowerCase());
      }
    }

    const addresses = [...watched] as Address[];
    const chunks: Address[][] = [];
    for (let i = 0; i < addresses.length; i += ADDRESS_CHUNK) chunks.push(addresses.slice(i, i + ADDRESS_CHUNK));
    const marketLogs = await Promise.all(
      chunks.map((address) =>
        this.client.getLogs({ address, events: marketEvents, fromBlock: from, toBlock: to, strict: true }),
      ),
    );

    // The launcher's logs come with the rest once its own cursor has caught up to this range.
    const runeLogs = withRunes ? await this.fetchRuneLogs(from, to) : [];

    return [
      ...[...factoryLogs, ...marketLogs.flat()].map((log) => ({
        address: log.address,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash,
        transactionHash: log.transactionHash,
        logIndex: log.logIndex,
        eventName: log.eventName,
        args: log.args as Record<string, unknown>,
      })),
      ...runeLogs,
    ];
  }

  /** Indexes [from, to]; returns the new cursor (from - 1 if the range must shrink first). */
  private async indexRange(from: bigint, to: bigint, cursor: bigint): Promise<bigint> {
    const endBefore = await this.client.getBlock({ blockNumber: to });
    // Read before any block is written: writing moves the main cursor past the launcher's.
    const runesInStep = this.runeLauncher !== undefined && this.runesInStep();
    let logs: DecodedLog[];
    try {
      logs = await this.fetchLogs(from, to, runesInStep);
    } catch (error) {
      if (to === from) throw error;
      this.range = Math.max(1, Math.floor(Number(to - from + 1n) / 2));
      this.log.warn({ from: from.toString(), to: to.toString(), range: this.range }, "log range shrunk");
      return cursor;
    }
    // The end block keeping its hash across the reads means every block up to it did too, so
    // all logs came from that one chain. The cursor block keeping its stored hash means that
    // chain continues the one already indexed.
    const [endAfter, cursorNow] = await Promise.all([
      this.client.getBlock({ blockNumber: to }),
      cursor >= this.options.deployBlock ? this.hashAt(cursor) : Promise.resolve(null),
    ]);
    if (endAfter.hash !== endBefore.hash) throw new ChainMoved(`block ${to} changed while it was read`);
    if (cursorNow !== null && cursorNow !== getBlock(this.db, cursor)?.hash) {
      throw new ChainMoved(`block ${cursor} changed while it was read`);
    }

    const byBlock = new Map<bigint, DecodedLog[]>();
    for (const log of logs) {
      const list = byBlock.get(log.blockNumber);
      if (list === undefined) byBlock.set(log.blockNumber, [log]);
      else list.push(log);
    }
    const numbers = [...byBlock.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const headers = await Promise.all(numbers.map((blockNumber) => this.client.getBlock({ blockNumber })));

    const adapterMarket = new Map(
      this.db
        .prepare<[], { address: string; adapter: string }>("SELECT address, adapter FROM markets")
        .all()
        .map((row) => [row.adapter, row.address] as const),
    );

    for (const [i, number] of numbers.entries()) {
      const header = headers[i];
      const blockLogs = byBlock.get(number) ?? [];
      if (header === undefined) throw new ChainMoved(`block ${number} missing`);
      if (blockLogs.some((log) => log.blockHash !== header.hash)) throw new ChainMoved(`block ${number} changed`);
      const time = Number(header.timestamp);
      const batch = buildBatch(
        { number, hash: header.hash, parentHash: header.parentHash, time },
        blockLogs,
        this.factory,
        adapterMarket,
        this.runeLauncher,
      );
      for (const market of batch.markets) {
        market.withdrawal_window = await readWithdrawalWindow(this.client, market.address as Address);
      }
      const { markets, accounts } = await this.readState(number, time, batch.touchedMarkets, batch.touchedAccounts, [
        ...batch.markets.map((m) => [m.address, m.adapter] as const),
      ]);
      writeBlock(this.db, batch, markets, accounts);
    }

    if (numbers.at(-1) !== to) {
      this.db.transaction(() => {
        putBlock(this.db, {
          number: Number(to),
          hash: endAfter.hash,
          parent_hash: endAfter.parentHash,
          time: Number(endAfter.timestamp),
        });
        setCursor(this.db, to);
      })();
    }
    // The launcher's logs were read with this range, so its cursor moves with the main one.
    if (runesInStep) setMeta(this.db, "rune_cursor", to.toString());
    this.range = Math.min(this.options.logRangeMax, this.range * 2);
    if (logs.length > 0) {
      this.log.debug({ from: from.toString(), to: to.toString(), logs: logs.length }, "range indexed");
    }
    return to;
  }

  /**
   * Reads market and account state at `blockNumber`. A node that no longer serves state that
   * old (not an archive node) only costs the snapshot, never the events: its answer is
   * recognised at any depth, and any other failure skips the snapshot only below the reorg depth.
   */
  private async readState(
    blockNumber: bigint,
    time: number,
    touchedMarkets: Iterable<string>,
    touchedAccounts: Map<string, Set<string>>,
    newMarkets: (readonly [string, string])[],
  ): Promise<{ markets: MarketSnapshotRow[]; accounts: AccountSnapshotRow[] }> {
    const head = this.head ?? blockNumber;
    const depth = head - blockNumber;
    if (this.noOldState && depth > BigInt(this.options.reorgDepth)) return { markets: [], accounts: [] };
    const adapters = new Map<string, string>(newMarkets);
    for (const row of this.db
      .prepare<[], { address: string; adapter: string }>("SELECT address, adapter FROM markets")
      .all()) {
      adapters.set(row.address, row.adapter);
    }
    try {
      const markets = await Promise.all(
        [...touchedMarkets].flatMap((market) => {
          const adapter = adapters.get(market);
          return adapter === undefined
            ? []
            : [readMarketSnapshot(this.client, market as Address, adapter as Address, blockNumber, time)];
        }),
      );
      const accounts = await Promise.all(
        [...touchedAccounts].flatMap(([market, set]) =>
          [...set].map((account) =>
            readAccountSnapshot(this.client, market as Address, account as Address, blockNumber, time),
          ),
        ),
      );
      return { markets, accounts };
    } catch (error) {
      const old = isNoOldStateError(error);
      if (!old && depth <= BigInt(this.options.reorgDepth)) throw error;
      if (old && !this.noOldState) {
        this.noOldState = true;
        this.log.warn(
          { block: blockNumber.toString(), depth: depth.toString(), reorgDepth: this.options.reorgDepth },
          "the RPC keeps no state this old: state is read only near the head from now on",
        );
        return { markets: [], accounts: [] };
      }
      this.log.warn(
        { block: blockNumber.toString(), err: error instanceof Error ? error.message : String(error) },
        "state not readable at this block: snapshot skipped",
      );
      return { markets: [], accounts: [] };
    }
  }

  /** Fresh state for every market and every open position, at the last indexed block. */
  async refreshSnapshots(cursor: bigint): Promise<void> {
    const block = getBlock(this.db, cursor);
    if (block === undefined) return;
    const markets = this.db.prepare<[], { address: string }>("SELECT address FROM markets").all();
    if (markets.length === 0) return;
    const open = this.db
      .prepare<[], { market: string; account: string }>(
        `SELECT s.market, s.account FROM account_snapshots s
         JOIN (SELECT market, account, MAX(block) AS block FROM account_snapshots GROUP BY market, account) last
           ON s.market = last.market AND s.account = last.account AND s.block = last.block
         WHERE s.size != '0'`,
      )
      .all();
    const accounts = new Map<string, Set<string>>();
    for (const row of open) {
      let set = accounts.get(row.market);
      if (set === undefined) accounts.set(row.market, (set = new Set()));
      set.add(row.account);
    }
    const state = await this.readState(
      cursor,
      block.time,
      markets.map((m) => m.address),
      accounts,
      [],
    );
    if (getCursor(this.db) !== cursor) return;
    this.db.transaction(() => writeSnapshots(this.db, state.markets, state.accounts))();
  }
}
