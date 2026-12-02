export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export interface LoggerOptions {
  /** Where each line goes; stdout by default. */
  write?: (line: string) => void;
  /** Clock, for tests. */
  now?: () => Date;
  /**
   * Exact strings that must never appear in a line, such as the keeper's key. Read on every
   * line, so a secret added to the array later is masked too.
   */
  redact?: readonly string[];
}

const SECRET_FIELD = /key|secret|mnemonic|seed|password/i;
const REDACTED = "[redacted]";

function toJsonValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) return value.message;
  return value;
}

/**
 * JSON-lines logger. Every line carries `time` in UTC (ISO 8601 with `Z`), `level` and `event`.
 * Fields whose names look like secrets are dropped, and every string in `redact` is masked
 * wherever it appears, so a key can never reach the log.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const write = options.write ?? ((line: string) => process.stdout.write(line + "\n"));
  const now = options.now ?? (() => new Date());
  const redact = options.redact ?? [];

  const emit = (level: LogLevel, event: string, fields: LogFields = {}) => {
    const record: LogFields = {time: now().toISOString(), level, event};
    for (const [name, value] of Object.entries(fields)) {
      if (SECRET_FIELD.test(name)) continue;
      record[name] = value;
    }
    let line = JSON.stringify(record, (_name, value: unknown) => toJsonValue(value));
    for (const secret of redact) {
      if (secret.length === 0) continue;
      line = line.split(secret).join(REDACTED);
      const bare = secret.startsWith("0x") ? secret.slice(2) : secret;
      if (bare.length > 0) line = line.split(bare).join(REDACTED);
    }
    write(line);
  };

  return {
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}
