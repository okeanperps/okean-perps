import { pino, type Logger } from "pino";

export type { Logger };

/** JSON lines on stdout, each with an ISO-8601 UTC timestamp. */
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
