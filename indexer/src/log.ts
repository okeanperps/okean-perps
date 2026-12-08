import { pino, type Logger } from "pino";

export type { Logger };

/**
 * What an error says, for a log line: a system error's call and code (its message would hold a
 * file path), otherwise its message. Never a stack.
 */
export function errorText(error: unknown): string {
  const e = error as { code?: unknown; syscall?: unknown } | null;
  if (typeof e?.code === "string" && typeof e.syscall === "string") return `${e.syscall} failed (${e.code})`;
  return error instanceof Error ? error.message : String(error);
}

/**
 * JSON lines on stdout, each with an ISO-8601 UTC timestamp. Nothing about the machine: pino's
 * default pid and hostname are left out.
 */
export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "indexer" },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    destination,
  );
}
