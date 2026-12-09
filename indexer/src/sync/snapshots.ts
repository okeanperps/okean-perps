import type { Address, PublicClient } from "viem";
import { perpMarketAbi, priceAdapterAbi } from "../generated/abis.js";

export interface MarketSnapshotRow {
  market: string;
  block: number;
  time: number;
  price: string;
  price_time: number;
  price_status: number;
  long_size: string;
  short_size: string;
  long_funding_index: string;
  short_funding_index: string;
  funding_rate: string | null;
  backing: string;
  creator_stake: string;
  lp_assets: string;
  total_shares: string;
  insurance: string;
  insurance_target: string | null;
  bad_debt: string;
  nav_for_withdrawal: string | null;
  skew_cap: string | null;
  open_interest_cap: string | null;
  haircut_ratio: string | null;
}

export interface AccountSnapshotRow {
  market: string;
  account: string;
  block: number;
  time: number;
  margin: string;
  size: string;
  entry_price: string;
}

type MarketView =
  | "longSize"
  | "shortSize"
  | "longFundingIndex"
  | "shortFundingIndex"
  | "backing"
  | "creatorStake"
  | "lpAssets"
  | "totalShares"
  | "insurance"
  | "badDebt"
  | "insuranceTarget"
  | "navForWithdrawal"
  | "skewCap"
  | "openInterestCap"
  | "haircutRatio"
  | "fundingRate";

/**
 * Views a snapshot cannot do without; the rest are stored as null if they revert. The funding
 * rate is the market's own fundingRate() view, read as-is and never recomputed here; it is null
 * only for a market built before that view existed.
 */
const REQUIRED: MarketView[] = [
  "longSize",
  "shortSize",
  "longFundingIndex",
  "shortFundingIndex",
  "backing",
  "creatorStake",
  "lpAssets",
  "totalShares",
  "insurance",
  "badDebt",
];
const OPTIONAL: MarketView[] = [
  "insuranceTarget",
  "navForWithdrawal",
  "skewCap",
  "openInterestCap",
  "haircutRatio",
  "fundingRate",
];

function str(value: unknown): string {
  if (typeof value !== "bigint") throw new TypeError(`expected an integer, got ${typeof value}`);
  return value.toString();
}

export async function readMarketSnapshot(
  client: PublicClient,
  market: Address,
  adapter: Address,
  blockNumber: bigint,
  time: number,
): Promise<MarketSnapshotRow> {
  const read = (functionName: MarketView) =>
    client.readContract({ address: market, abi: perpMarketAbi, functionName, blockNumber }) as Promise<unknown>;

  const [required, optional, price, priceTime, status] = await Promise.all([
    Promise.all(REQUIRED.map(read)),
    Promise.allSettled(OPTIONAL.map(read)),
    client.readContract({ address: adapter, abi: priceAdapterAbi, functionName: "lastPrice", blockNumber }),
    client.readContract({ address: adapter, abi: priceAdapterAbi, functionName: "lastUpdatedAt", blockNumber }),
    client.readContract({ address: adapter, abi: priceAdapterAbi, functionName: "status", blockNumber }),
  ]);
  const r = (name: MarketView): string => str(required[REQUIRED.indexOf(name)]);
  const o = (name: MarketView): string | null => {
    const settled = optional[OPTIONAL.indexOf(name)];
    return settled?.status === "fulfilled" ? str(settled.value) : null;
  };

  return {
    market: market.toLowerCase(),
    block: Number(blockNumber),
    time,
    price: price.toString(),
    price_time: Number(priceTime),
    price_status: Number(status),
    long_size: r("longSize"),
    short_size: r("shortSize"),
    long_funding_index: r("longFundingIndex"),
    short_funding_index: r("shortFundingIndex"),
    funding_rate: o("fundingRate"),
    backing: r("backing"),
    creator_stake: r("creatorStake"),
    lp_assets: r("lpAssets"),
    total_shares: r("totalShares"),
    insurance: r("insurance"),
    insurance_target: o("insuranceTarget"),
    bad_debt: r("badDebt"),
    nav_for_withdrawal: o("navForWithdrawal"),
    skew_cap: o("skewCap"),
    open_interest_cap: o("openInterestCap"),
    haircut_ratio: o("haircutRatio"),
  };
}

export async function readAccountSnapshot(
  client: PublicClient,
  market: Address,
  account: Address,
  blockNumber: bigint,
  time: number,
): Promise<AccountSnapshotRow> {
  const [margin, position] = await Promise.all([
    client.readContract({ address: market, abi: perpMarketAbi, functionName: "margin", args: [account], blockNumber }),
    client.readContract({ address: market, abi: perpMarketAbi, functionName: "positions", args: [account], blockNumber }),
  ]);
  const [size, entryPrice] = position;
  return {
    market: market.toLowerCase(),
    account: account.toLowerCase(),
    block: Number(blockNumber),
    time,
    margin: margin.toString(),
    size: size.toString(),
    entry_price: entryPrice.toString(),
  };
}

/**
 * The market's WITHDRAWAL_WINDOW. It is a constant in the contract's code, so it is read at the
 * latest block, which every node serves, never at a historical one.
 */
export async function readWithdrawalWindow(client: PublicClient, market: Address): Promise<number> {
  const window = await client.readContract({
    address: market,
    abi: perpMarketAbi,
    functionName: "WITHDRAWAL_WINDOW",
    blockTag: "latest",
  });
  return Number(window);
}

/**
 * What nodes that keep only recent state (not archive nodes) answer for a read at an older
 * block, as viem reports it: the node's own message is in the error's details.
 */
const NO_OLD_STATE = [
  /missing trie node/i,
  /historical state\b.*\bnot available/i,
  /historical state\b.*\bunavailable/i,
  /\bstate\b.*\bis not available/i,
];

/** Whether `error` says the node does not keep the state of the block the read asked for. */
export function isNoOldStateError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    const e = current as { message?: unknown; details?: unknown; shortMessage?: unknown; cause?: unknown };
    for (const text of [e.details, e.shortMessage, e.message]) {
      if (typeof text === "string" && NO_OLD_STATE.some((pattern) => pattern.test(text))) return true;
    }
    current = e.cause;
  }
  return false;
}
