import { isAddress } from "viem";

export class ApiError extends Error {
  constructor(
    readonly status: 400 | 404 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const ONE = 10n ** 18n;
export const NOTIONAL_SCALE = 10n ** 30n;

/** MarketTiers.Tier, in declaration order. */
const TIERS = ["guarded", "standard"] as const;
/** PriceStatus, in declaration order. */
const PRICE_STATUSES = ["live", "closeOnly", "paused"] as const;

export function tierName(tier: number): string {
  return TIERS[tier] ?? `tier${tier}`;
}

export function priceStatusName(status: number): string {
  return PRICE_STATUSES[status] ?? `status${status}`;
}

export function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export function notional(size: bigint, price: bigint): bigint {
  return (abs(size) * price) / NOTIONAL_SCALE;
}

export function address(value: string | undefined, name: string): string {
  if (value === undefined || !isAddress(value, { strict: false })) {
    throw new ApiError(400, "bad_request", `${name} must be an address`);
  }
  return value.toLowerCase();
}

export function integer(value: string | undefined, name: string, min: number, max: number): number | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^\d+$/.test(value)) throw new ApiError(400, "bad_request", `${name} must be a whole number`);
  const n = Number(value);
  if (n < min || n > max) throw new ApiError(400, "bad_request", `${name} must be between ${min} and ${max}`);
  return n;
}

export const MAX_LIMIT = 500;
export const DEFAULT_LIMIT = 100;

export function limit(value: string | undefined): number {
  return integer(value, "limit", 1, MAX_LIMIT) ?? DEFAULT_LIMIT;
}

export interface Position {
  block: number;
  log_index: number;
}

export function encodeCursor(row: Position): string {
  return Buffer.from(`${row.block}:${row.log_index}`).toString("base64url");
}

export function decodeCursor(value: string | undefined): Position | undefined {
  if (value === undefined || value === "") return undefined;
  const match = /^(\d+):(\d+)$/.exec(Buffer.from(value, "base64url").toString());
  if (match === null) throw new ApiError(400, "bad_request", "cursor is not valid");
  return { block: Number(match[1]), log_index: Number(match[2]) };
}

/** SQL for "older than the cursor", with its parameters. */
export function before(cursor: Position | undefined, prefix = ""): { sql: string; params: number[] } {
  if (cursor === undefined) return { sql: "", params: [] };
  return { sql: ` AND (${prefix}block, ${prefix}log_index) < (?, ?)`, params: [cursor.block, cursor.log_index] };
}

/** Rows were fetched with limit + 1; returns the page and the cursor to the next one. */
export function page<T extends Position>(rows: T[], size: number): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > size && last !== undefined ? encodeCursor(last) : null };
}

export function eventRef(row: { block: number; time: number; tx: string; log_index: number }) {
  return { block: row.block, time: row.time, tx: row.tx, logIndex: row.log_index };
}
