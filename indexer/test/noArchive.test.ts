import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  keccak256,
  numberToHex,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { chainById, createClient, ROBINHOOD_TESTNET_ID } from "../src/chain.js";
import { getCursor, openDatabase, type Db } from "../src/db/db.js";
import { marketFactoryAbi, perpMarketAbi, priceAdapterAbi } from "../src/generated/abis.js";
import { createLogger } from "../src/log.js";
import { Indexer } from "../src/sync/indexer.js";
import { isNoOldStateError } from "../src/sync/snapshots.js";

const FACTORY = "0x00000000000000000000000000000000000000f1" as Address;
const MARKET = "0x9032e08f1b9c49effe9ebc394ae16ad71a4fb21d" as Address;
const ADAPTER = "0x00000000000000000000000000000000000000b1" as Address;
const POOL = "0x00000000000000000000000000000000000000c1" as Address;
const MARKET_2 = "0x00000000000000000000000000000000000000a2" as Address;
const ADAPTER_2 = "0x00000000000000000000000000000000000000b2" as Address;
const POOL_2 = "0x00000000000000000000000000000000000000c2" as Address;
const MARKET_3 = "0x00000000000000000000000000000000000000a3" as Address;
const ADAPTER_3 = "0x00000000000000000000000000000000000000b3" as Address;
const POOL_3 = "0x00000000000000000000000000000000000000c3" as Address;
const CREATOR = "0x00000000000000000000000000000000000000d1" as Address;
const TOKEN = "0x00000000000000000000000000000000000000e1" as Address;

const DEPLOY_BLOCK = 10n;
const CREATED_AT = 15n;
const HEAD = 20n;
const WINDOW = 172_800n;

/** What the Robinhood Chain testnet RPC, which keeps no old state, answers for an older block. */
const MISSING_TRIE_NODE =
  "missing trie node 5c1a9a0ce1b5f7e0e5d0b2f8d1a4c3e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2 (path ) " +
  "state 0x5c1a9a0ce1b5f7e0e5d0b2f8d1a4c3e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2 is not available, not found";
const HISTORICAL_STATE =
  "historical state 0x5c1a9a0ce1b5f7e0e5d0b2f8d1a4c3e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2 is not available";

const blockHash = (n: bigint): Hex => keccak256(toHex(`block ${n}`));

function header(n: bigint) {
  return {
    number: numberToHex(n),
    hash: blockHash(n),
    parentHash: n === 0n ? `0x${"00".repeat(32)}` : blockHash(n - 1n),
    timestamp: numberToHex(1_796_700_000n + n),
    nonce: "0x0000000000000000",
    miner: `0x${"00".repeat(20)}`,
    extraData: "0x",
    gasLimit: "0x1c9c380",
    gasUsed: "0x0",
    baseFeePerGas: "0x0",
    difficulty: "0x0",
    size: "0x200",
    transactions: [],
    uncles: [],
  };
}

/** The factory's MarketCreated log for `market`, launched at block `at`. */
function created(market: Address, adapter: Address, pool: Address, at: bigint) {
  const topics = encodeEventTopics({
    abi: marketFactoryAbi,
    eventName: "MarketCreated",
    args: { market, pool, creator: CREATOR },
  });
  const event = marketFactoryAbi.find((item) => item.type === "event" && item.name === "MarketCreated");
  if (event?.type !== "event") throw new Error("MarketCreated is missing from the factory ABI");
  const unindexed = event.inputs.filter((input) => !input.indexed);
  const values: Record<string, unknown> = { adapter, token: TOKEN, tier: 0, maxOpenInterest: 5n, stake: 7n };
  return {
    address: FACTORY,
    topics,
    data: encodeAbiParameters(
      unindexed,
      unindexed.map((input) => values[input.name ?? ""]),
    ),
    blockNumber: numberToHex(at),
    blockHash: blockHash(at),
    transactionHash: keccak256(toHex(`create ${market}`)),
    transactionIndex: "0x0",
    logIndex: "0x0",
    removed: false,
  };
}

const marketCreated = created(MARKET, ADAPTER, POOL, CREATED_AT);

interface RpcError {
  code: number;
  message: string;
}

interface MockChain {
  url: string;
  /** Every eth_call, as [function name, block parameter]. */
  calls: [string, string][];
}

let server: Server | undefined;
let db: Db | undefined;

afterEach(async () => {
  db?.close();
  db = undefined;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/**
 * A JSON-RPC node at 127.0.0.1 with blocks up to HEAD and one market launched at CREATED_AT. It
 * serves eth_call at the latest block only: at any numbered block it answers with `oldState`, as
 * a node that keeps no old state does.
 */
async function mockChain(
  oldState: RpcError,
  launches = [marketCreated],
  heads: bigint[] = [HEAD],
): Promise<MockChain> {
  let headReads = 0;
  const top = heads.reduce((a, b) => (a > b ? a : b));
  const calls: [string, string][] = [];
  const answer = (request: { id: number; method: string; params: unknown[] }) => {
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: request.id, result });
    const fail = (error: RpcError) => ({ jsonrpc: "2.0", id: request.id, error });
    switch (request.method) {
      case "eth_chainId":
        return ok(numberToHex(ROBINHOOD_TESTNET_ID));
      case "eth_blockNumber":
        // The chain moves on: each read of the head gives the next one in `heads`, then stays.
        return ok(numberToHex(heads[Math.min(headReads++, heads.length - 1)] ?? HEAD));
      case "eth_getBlockByNumber": {
        const n = BigInt(request.params[0] as string);
        return ok(n <= top ? header(n) : null);
      }
      case "eth_getLogs": {
        const filter = request.params[0] as { address?: string | string[]; fromBlock: Hex; toBlock: Hex };
        const addresses = [filter.address ?? []].flat().map((a) => a.toLowerCase());
        const inRange = (log: { blockNumber: Hex }) =>
          BigInt(filter.fromBlock) <= BigInt(log.blockNumber) && BigInt(log.blockNumber) <= BigInt(filter.toBlock);
        return ok(addresses.includes(FACTORY) ? launches.filter(inRange) : []);
      }
      case "eth_call": {
        const [call, block] = request.params as [{ data: Hex }, string];
        let functionName: string = call.data.slice(0, 10);
        try {
          ({ functionName } = decodeFunctionData({ abi: [...perpMarketAbi, ...priceAdapterAbi], data: call.data }));
        } catch {
          // Not a market or price adapter call: listed by its selector.
        }
        calls.push([functionName, block]);
        if (block !== "latest") return fail(oldState);
        if (functionName === "WITHDRAWAL_WINDOW") {
          return ok(encodeFunctionResult({ abi: perpMarketAbi, functionName: "WITHDRAWAL_WINDOW", result: WINDOW }));
        }
        return fail({ code: -32000, message: "execution reverted" });
      }
      default:
        return fail({ code: -32601, message: `the method ${request.method} does not exist` });
    }
  };
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      const parsed = JSON.parse(body) as Parameters<typeof answer>[0] | Parameters<typeof answer>[0][];
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls };
}

function indexerFor(url: string, reorgDepth = 128, logRangeMax = 100): { indexer: Indexer; db: Db } {
  const opened = openDatabase(":memory:", { chainId: ROBINHOOD_TESTNET_ID, deployBlock: DEPLOY_BLOCK, factory: FACTORY });
  db = opened;
  const client = createClient(chainById(ROBINHOOD_TESTNET_ID), url);
  const indexer = new Indexer(
    opened,
    client,
    {
      factory: FACTORY,
      deployBlock: DEPLOY_BLOCK,
      logRangeMax,
      reorgDepth,
      snapshotIntervalS: 60,
      pollIntervalMs: 10,
    },
    createLogger("silent"),
  );
  return { indexer, db: opened };
}

describe("an RPC without old state", () => {
  it.each([
    ["missing trie node", MISSING_TRIE_NODE],
    ["historical state not available", HISTORICAL_STATE],
  ])("indexes past a market's launch when old reads fail with %s", async (_, message) => {
    const chain = await mockChain({ code: -32000, message });
    const { indexer, db } = indexerFor(chain.url);

    await indexer.tick();

    expect(getCursor(db)).toBe(HEAD);
    // The constant is read once, at the latest block, never at the launch block.
    expect(chain.calls.filter(([name]) => name === "WITHDRAWAL_WINDOW")).toEqual([["WITHDRAWAL_WINDOW", "latest"]]);
    const market = db.prepare("SELECT address, withdrawal_window FROM markets").get();
    expect(market).toEqual({ address: MARKET, withdrawal_window: Number(WINDOW) });
    // The state reads at the launch block were answered "no old state" and only cost the snapshot.
    expect(chain.calls.some(([name, block]) => name !== "WITHDRAWAL_WINDOW" && block === numberToHex(CREATED_AT))).toBe(
      true,
    );
    expect(db.prepare("SELECT COUNT(*) AS n FROM market_snapshots").get()).toEqual({ n: 0 });
  });

  it("stops asking for old state once the RPC has said it keeps none, but still reads near the head", async () => {
    // Launches at 15 and 16 (more than REORG_DEPTH 2 below the head, 20) and at 19 (within it).
    const launches = [
      marketCreated,
      created(MARKET_2, ADAPTER_2, POOL_2, 16n),
      created(MARKET_3, ADAPTER_3, POOL_3, 19n),
    ];
    const chain = await mockChain({ code: -32000, message: HISTORICAL_STATE }, launches);
    const { indexer, db } = indexerFor(chain.url, 2);

    await indexer.tick();

    expect(getCursor(db)).toBe(HEAD);
    expect(db.prepare("SELECT COUNT(*) AS n FROM markets").get()).toEqual({ n: 3 });
    const stateReadsAt = (block: bigint) =>
      chain.calls.filter(([name, at]) => name !== "WITHDRAWAL_WINDOW" && at === numberToHex(block)).length;
    // Asked once at 15 and refused; never asked at 16; still asked at 19, near the head.
    expect(stateReadsAt(15n)).toBeGreaterThan(0);
    expect(stateReadsAt(16n)).toBe(0);
    expect(stateReadsAt(19n)).toBeGreaterThan(0);
  });

  it("is caught up only after a poll that starts near the head, not at the end of a long catch-up", async () => {
    // The first poll sees head 20 from the deploy block, 11 blocks behind with ranges of 3; by the
    // time it gets there the chain is at 30.
    const chain = await mockChain({ code: -32000, message: HISTORICAL_STATE }, [marketCreated], [20n, 30n]);
    const { indexer, db } = indexerFor(chain.url, 128, 3);
    const caughtUp = () => db.prepare("SELECT value FROM meta WHERE key = 'caught_up'").get();

    await indexer.tick();
    expect(getCursor(db)).toBe(20n);
    expect(caughtUp()).toBeUndefined();
    // Health shows the real head, not the one the poll started with.
    expect(indexer.status()).toEqual({ state: "syncing", headBlock: 30n });

    await indexer.tick(); // 20 to 30: still started 10 behind
    expect(getCursor(db)).toBe(30n);
    expect(caughtUp()).toBeUndefined();

    await indexer.tick(); // starts at the head
    expect(caughtUp()).toEqual({ value: "1" });
    expect(indexer.status()).toEqual({ state: "live", headBlock: 30n });
  });

  it("still retries a recent block whose reads fail for another reason", async () => {
    const chain = await mockChain({ code: -32000, message: "upstream request timed out" });
    const { indexer, db } = indexerFor(chain.url);

    await expect(indexer.tick()).rejects.toThrow(/timed out/);
    expect(getCursor(db) ?? 0n).toBeLessThan(CREATED_AT);
  });

  it("recognises the node's answer through viem's error, and nothing else", async () => {
    const chain = await mockChain({ code: -32000, message: MISSING_TRIE_NODE });
    const client = createClient(chainById(ROBINHOOD_TESTNET_ID), chain.url);
    const error = await client
      .readContract({ address: MARKET, abi: perpMarketAbi, functionName: "WITHDRAWAL_WINDOW", blockNumber: CREATED_AT })
      .catch((e: unknown) => e);
    // As the indexer's log showed it: viem's own words, with the node's message in the details.
    expect(String(error)).toMatch(/Missing or invalid parameters/);
    expect(isNoOldStateError(error)).toBe(true);

    expect(isNoOldStateError(new Error("state 0xab is not available"))).toBe(true);
    expect(isNoOldStateError(new Error("required historical state unavailable"))).toBe(true);
    expect(isNoOldStateError(new Error("execution reverted"))).toBe(false);
    expect(isNoOldStateError(new Error("upstream request timed out"))).toBe(false);
  });
});
