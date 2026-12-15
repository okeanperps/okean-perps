import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { openDatabase, setMeta, type Db } from "../src/db/db.js";
import { createLogger, errorText } from "../src/log.js";
import type { IndexerStatus } from "../src/sync/indexer.js";

const FACTORY = "0x00000000000000000000000000000000000000f1";

/** Strings that would say something about this machine if a response or log line held them. */
function machineStrings(): string[] {
  const list = [hostname(), homedir(), tmpdir(), process.cwd(), import.meta.dirname];
  try {
    list.push(userInfo().username);
  } catch {
    // No user name to leak.
  }
  return list.filter((s) => s.length >= 3).map((s) => s.toLowerCase());
}

function expectNothingAboutTheMachine(text: string): void {
  const lower = text.toLowerCase();
  for (const s of machineStrings()) expect(lower).not.toContain(s);
  expect(text).not.toMatch(/\bat \S+ \(|node:internal|\.ts:\d+|\.js:\d+|stack/i);
  expect(text).not.toMatch(/[A-Za-z]:\\|\\\\/);
}

/** The only headers a response may carry: none names the server, its software or the machine. */
const ALLOWED_HEADERS = new Set([
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "connection",
  "content-length",
  "content-type",
  "date",
  "keep-alive",
  "transfer-encoding",
  "vary",
]);

describe("nothing about the machine in any answer", () => {
  let db: Db;
  let server: ServerType;
  let base: string;
  let status: () => IndexerStatus = () => ({ state: "syncing", headBlock: 5n }) as IndexerStatus;
  const logged: string[] = [];

  beforeAll(async () => {
    db = openDatabase(":memory:", { chainId: 46630, deployBlock: 1n, factory: FACTORY });
    const log = createLogger("info", { write: (line: string) => void logged.push(line) });
    const app = createApi({ db, chainId: 46630, deployBlock: 1n, status: () => status(), log });
    server = await new Promise<ServerType>((done) => {
      const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => done(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((done) => server.close(done));
    db.close();
  });

  afterEach(() => {
    status = () => ({ state: "syncing", headBlock: 5n }) as IndexerStatus;
  });

  async function check(path: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${base}${path}`, init);
    const text = await response.text();
    for (const [name, value] of response.headers) {
      expect(ALLOWED_HEADERS, `header ${name}`).toContain(name);
      expectNothingAboutTheMachine(value);
    }
    // The only time in a response header is the HTTP date, which is always UTC (GMT).
    expect(response.headers.get("date")).toMatch(/ GMT$/);
    expectNothingAboutTheMachine(text);
    return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
  }

  it("answers data, errors and preflights with plain bodies and known headers only", async () => {
    expect((await check("/v1/health")).status).toBe(200);
    expect(await check("/v1/markets")).toEqual({
      status: 503,
      body: { error: { code: "not_ready", message: "still indexing from the deploy block" } },
    });
    setMeta(db, "caught_up", "1");
    expect((await check("/v1/markets")).status).toBe(200);
    expect((await check("/v1/markets/0x12")).body).toEqual({
      error: { code: "bad_request", message: expect.any(String) },
    });
    expect(await check("/nowhere")).toEqual({ status: 404, body: { error: { code: "not_found", message: "no such route" } } });
    expect((await check("/v1/health", { method: "POST" })).status).toBe(404);
    expect((await check("/v1/markets/%E0%A4%A")).status).toBeGreaterThanOrEqual(400);
    const preflight = await check("/v1/markets", {
      method: "OPTIONS",
      headers: { origin: "https://example.org", "access-control-request-method": "GET" },
    });
    expect(preflight.status).toBe(204);
  });

  it("answers an internal error with a plain code and message, never the error or its stack", async () => {
    status = () => {
      const error = new Error(`cannot open ${join(homedir(), "secret", "file.sqlite")} on ${hostname()}`);
      throw error;
    };
    expect(await check("/v1/health")).toEqual({
      status: 500,
      body: { error: { code: "internal", message: "internal error" } },
    });
  });

  it("never logs or stores a visitor's address, forwarded or not", async () => {
    const visitor = "203.0.113.77";
    const headers = {
      "x-forwarded-for": `${visitor}, 198.51.100.9`,
      "x-real-ip": visitor,
      forwarded: `for=${visitor}`,
      "cf-connecting-ip": visitor,
      "true-client-ip": visitor,
    };
    logged.length = 0;
    await check("/v1/health", { headers });
    await check("/v1/markets/0x12", { headers });
    await check("/nowhere", { headers });
    status = () => {
      throw new Error("internal");
    };
    await check("/v1/health", { headers });
    // The failure was logged, by its path only: no visitor, forwarded or direct (127.0.0.1 here).
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(visitor);
      expect(line).not.toContain("198.51.100.9");
      expect(line).not.toContain("127.0.0.1");
    }
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((t) => t.name);
    for (const table of tables) {
      const rows = JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all(), (_k, v: unknown) =>
        typeof v === "bigint" ? v.toString() : v,
      );
      expect(rows).not.toContain(visitor);
      expect(rows).not.toContain("127.0.0.1");
    }
    // And no source file reads one.
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : [],
      );
    for (const file of sources(join(import.meta.dirname, "..", "src"))) {
      // Comments may say what is never read; the code must not read it.
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      // "forwarded" as a word of its own: the Forwarded header, not an event such as
      // CreatorFeesForwarded.
      expect(code, file).not.toMatch(/x-forwarded|x-real-ip|\bforwarded\b|remoteAddress|getConnInfo|conninfo|\.socket\b/i);
    }
  });

  it("logs JSON lines with UTC times and no process id or host name, whatever TZ says", () => {
    const lines: string[] = [];
    const before = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    try {
      createLogger("info", { write: (line: string) => void lines.push(line) }).info({ block: 1 }, "range indexed");
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
    const line = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(Object.keys(line).sort()).toEqual(["block", "level", "msg", "service", "time"]);
    expect(line.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expectNothingAboutTheMachine(lines[0] as string);
    for (const entry of logged) expect(Object.keys(JSON.parse(entry) as object)).not.toContain("hostname");
  });

  it("describes a system error by its call and code, without the path in its message", () => {
    let error: unknown;
    try {
      readFileSync(join(homedir(), "no-such-folder", "no-such-file.json"));
    } catch (e) {
      error = e;
    }
    expect(errorText(error)).toBe("open failed (ENOENT)");
    expect(errorText(new Error("plain"))).toBe("plain");
    expect(errorText("text")).toBe("text");
  });
});
