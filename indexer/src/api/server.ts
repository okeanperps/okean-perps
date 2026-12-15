import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { getBlock, getCursor, getMeta, type Db } from "../db/db.js";
import { errorText, type Logger } from "../log.js";
import type { IndexerStatus } from "../sync/indexer.js";
import { address, ApiError, decodeCursor, integer, limit } from "./format.js";
import {
  ACCOUNT_EVENT_TYPES,
  ACTIVITY_DEFAULT_LIMIT,
  ACTIVITY_MAX_LIMIT,
  activity,
  earnings,
  marketEarnings,
  CANDLE_INTERVALS,
  candles,
  funding,
  getMarket,
  getMarketRow,
  getPool,
  history,
  liquidations,
  listMarkets,
  listPools,
  lpPositions,
  positions,
  trades,
  VAULT_FLOW_TYPES,
  VAULT_INTERVALS,
  vaultFlows,
  vaultHistory,
} from "./queries.js";
import { getRune, listRunes, RUNES_DEFAULT_LIMIT, RUNES_MAX_LIMIT } from "./runes.js";

export interface ApiOptions {
  db: Db;
  chainId: number;
  deployBlock: bigint;
  status: () => IndexerStatus;
  log: Logger;
  /**
   * The chain's rune launcher and whether its events are indexed up to the rest; absent on a
   * chain without one, whose rune routes answer with no runes.
   */
  runes?: { launcher: string; inStep: () => boolean };
}

const MAX_TIME = 2 ** 40;

function meta(db: Db): { indexedBlock: number; indexedTime: number } {
  const cursor = getCursor(db);
  const block = cursor === undefined ? undefined : getBlock(db, cursor);
  return { indexedBlock: block?.number ?? 0, indexedTime: block?.time ?? 0 };
}

function oneOf(value: string | undefined, name: string, allowed: readonly string[]): string | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value)) throw new ApiError(400, "bad_request", `${name} must be one of ${allowed.join(", ")}`);
  return value;
}

function time(c: Context, name: string): number | undefined {
  return integer(c.req.query(name), name, 0, MAX_TIME);
}

export function createApi(options: ApiOptions): Hono {
  const { db } = options;
  const app = new Hono();

  app.use("*", cors({ origin: "*", allowMethods: ["GET", "OPTIONS"] }));
  // Visitors are never recorded: no route, log line or table reads the remote address or a
  // forwarding header (X-Forwarded-For and the like). Errors log only the route's path.
  // Nothing in a response names the server, its software or its version.
  app.use("*", async (c, next) => {
    await next();
    c.res.headers.delete("server");
    c.res.headers.delete("x-powered-by");
  });

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: { code: error.code, message: error.message } }, error.status);
    }
    // The cause goes to the log; the answer is a plain code and message, never the error itself.
    options.log.error({ err: errorText(error), path: c.req.path }, "request failed");
    return c.json({ error: { code: "internal", message: "internal error" } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "no such route" } }, 404));

  app.get("/v1/health", (c) => {
    const status = options.status();
    const m = meta(db);
    const head = status.headBlock === null ? null : Number(status.headBlock);
    return c.json({
      chainId: options.chainId,
      deployBlock: Number(options.deployBlock),
      ...m,
      headBlock: head,
      lagBlocks: head === null ? null : Math.max(0, head - m.indexedBlock),
      status: status.state,
    });
  });

  // Every data route waits until the index has reached the head once, and stops serving if
  // indexing halted, so the app falls back to the chain instead of showing partial history.
  app.use("/v1/*", async (c, next) => {
    if (c.req.path === "/v1/health") return next();
    if (options.status().state === "halted") {
      throw new ApiError(503, "halted", "indexing halted after a reorg deeper than it keeps");
    }
    if (getMeta(db, "caught_up") !== "1") {
      throw new ApiError(503, "not_ready", "still indexing from the deploy block");
    }
    return next();
  });

  app.get("/v1/markets", (c) => {
    const flag = oneOf(c.req.query("active"), "active", ["true", "false"]);
    const m = meta(db);
    return c.json({ markets: listMarkets(db, flag === undefined ? undefined : flag === "true", m.indexedTime), ...m });
  });

  app.get("/v1/markets/:market", (c) => {
    const m = meta(db);
    return c.json({ market: getMarket(db, address(c.req.param("market"), "market"), m.indexedTime), ...m });
  });

  app.get("/v1/markets/:market/trades", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const account = c.req.query("account");
    const result = trades(
      db,
      market,
      account === undefined ? undefined : address(account, "account"),
      decodeCursor(c.req.query("cursor")),
      limit(c.req.query("limit")),
    );
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/markets/:market/candles", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const interval = oneOf(c.req.query("interval") ?? "1h", "interval", Object.keys(CANDLE_INTERVALS)) as string;
    const m = meta(db);
    const list = candles(db, market, CANDLE_INTERVALS[interval] as number, time(c, "from"), time(c, "to") ?? m.indexedTime);
    return c.json({ interval, candles: list, ...m });
  });

  app.get("/v1/markets/:market/liquidations", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const result = liquidations(db, market, decodeCursor(c.req.query("cursor")), limit(c.req.query("limit")));
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/markets/:market/funding", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const m = meta(db);
    return c.json({ points: funding(db, market, time(c, "from"), time(c, "to") ?? m.indexedTime), ...m });
  });

  app.get("/v1/markets/:market/vault/history", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const interval = oneOf(c.req.query("interval") ?? "1h", "interval", Object.keys(VAULT_INTERVALS)) as string;
    const m = meta(db);
    const points = vaultHistory(db, market, VAULT_INTERVALS[interval] as number, time(c, "from"), time(c, "to") ?? m.indexedTime);
    return c.json({ interval, points, ...m });
  });

  app.get("/v1/markets/:market/vault/flows", (c) => {
    const market = getMarketRow(db, address(c.req.param("market"), "market")).address;
    const type = oneOf(c.req.query("type"), "type", VAULT_FLOW_TYPES);
    const result = vaultFlows(db, market, type, decodeCursor(c.req.query("cursor")), limit(c.req.query("limit")));
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/activity", (c) => {
    const size = integer(c.req.query("limit"), "limit", 1, ACTIVITY_MAX_LIMIT) ?? ACTIVITY_DEFAULT_LIMIT;
    const result = activity(db, decodeCursor(c.req.query("before")), size);
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/earnings", (c) => {
    const m = meta(db);
    return c.json({ ...earnings(db, m.indexedTime), ...m });
  });

  app.get("/v1/markets/:market/earnings", (c) => {
    const m = meta(db);
    return c.json({ earnings: marketEarnings(db, address(c.req.param("market"), "market"), m.indexedTime), ...m });
  });

  // The rune routes wait, like the rest, until the launcher's own events have caught up.
  const runesReady = () => {
    if (options.runes !== undefined && !options.runes.inStep()) {
      throw new ApiError(503, "not_ready", "still indexing the rune launcher's events");
    }
  };

  app.get("/v1/runes", (c) => {
    runesReady();
    const size = integer(c.req.query("limit"), "limit", 1, RUNES_MAX_LIMIT) ?? RUNES_DEFAULT_LIMIT;
    const cursor = decodeCursor(c.req.query("before"));
    const m = meta(db);
    const launcher = options.runes?.launcher ?? null;
    const result = launcher === null ? { runes: [], next: null } : listRunes(db, cursor, size, m.indexedTime);
    return c.json({ launcher, ...result, ...m });
  });

  app.get("/v1/runes/:id", (c) => {
    runesReady();
    const id = integer(c.req.param("id"), "id", 1, Number.MAX_SAFE_INTEGER);
    if (id === undefined) throw new ApiError(400, "bad_request", "id must be a whole number");
    const m = meta(db);
    return c.json({ rune: getRune(db, id, m.indexedTime), ...m });
  });

  app.get("/v1/liquidations", (c) => {
    const result = liquidations(db, undefined, decodeCursor(c.req.query("cursor")), limit(c.req.query("limit")));
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/pools", (c) => c.json({ pools: listPools(db), ...meta(db) }));

  app.get("/v1/pools/:pool", (c) => c.json({ pool: getPool(db, address(c.req.param("pool"), "pool")), ...meta(db) }));

  app.get("/v1/accounts/:account/positions", (c) =>
    c.json({ positions: positions(db, address(c.req.param("account"), "account")), ...meta(db) }),
  );

  app.get("/v1/accounts/:account/history", (c) => {
    const account = address(c.req.param("account"), "account");
    const market = c.req.query("market");
    const result = history(
      db,
      account,
      market === undefined ? undefined : address(market, "market"),
      oneOf(c.req.query("type"), "type", ACCOUNT_EVENT_TYPES),
      decodeCursor(c.req.query("cursor")),
      limit(c.req.query("limit")),
    );
    return c.json({ ...result, ...meta(db) });
  });

  app.get("/v1/accounts/:account/vault", (c) =>
    c.json({ lp: lpPositions(db, address(c.req.param("account"), "account")), ...meta(db) }),
  );

  return app;
}
