import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {createLogger} from "../../src/log.js";

function capture(redact: string[] = []) {
  const lines: string[] = [];
  const log = createLogger({write: (l) => lines.push(l), redact});
  return {lines, log};
}

describe("createLogger", () => {
  it("writes one JSON object per line with a UTC time", () => {
    const {lines, log} = capture();
    log.info("pass_done", {block: 12n, markets: 2});
    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0] ?? "") as Record<string, unknown>;
    expect(record.level).toBe("info");
    expect(record.event).toBe("pass_done");
    expect(record.block).toBe("12");
    expect(record.markets).toBe(2);
    expect(String(record.time)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("drops fields named like secrets", () => {
    const {lines, log} = capture();
    log.info("start", {privateKey: "abc", apiSecret: "def", keeper: "0x01"});
    const record = JSON.parse(lines[0] ?? "") as Record<string, unknown>;
    expect(record).not.toHaveProperty("privateKey");
    expect(record).not.toHaveProperty("apiSecret");
    expect(record.keeper).toBe("0x01");
  });

  it("masks a redacted value anywhere, with or without 0x, even when added later", () => {
    const secrets: string[] = [];
    const {lines, log} = capture(secrets);
    const key = generatePrivateKey();
    secrets.push(key);
    log.error("fatal", {reason: `bad input ${key}`, other: key.slice(2)});
    expect(lines[0]).not.toContain(key.slice(2));
    expect(lines[0]).toContain("[redacted]");
  });

  it("writes errors as their message", () => {
    const {lines, log} = capture();
    log.warn("market_error", {reason: new Error("boom")});
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({reason: "boom", level: "warn"});
  });
});
