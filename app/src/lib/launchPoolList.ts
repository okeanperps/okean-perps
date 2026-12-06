import { getAddress, isAddress, type Address } from "viem";
import { NETWORKS, type NetworkKey } from "./network";

export interface ListedPool {
  address: Address;
  /** The token the pool pairs with the stablecoin. */
  token: Address;
  fee: number;
  tickSpacing: number;
  stableIsToken1: boolean;
}

export interface ChainPoolList {
  stablecoin: Address;
  /** The stablecoin's symbol as its token reported it when the list was made. */
  stablecoinSymbol: string;
  dexFactory: Address;
  toBlock: number;
  /** Every stablecoin pool the DEX factory created. */
  found: number;
  /** Stablecoin (raw units) a pool had to hold to be listed. */
  minBalance: string;
  pools: ListedPool[];
}

// Checked by hand rather than with a schema library: this file is our own script's output, and a
// schema library here would add to the code every page loads.
function fail(where: string): never {
  throw new Error(`The stablecoin pool list is not the build script's: ${where}.`);
}

function address(value: unknown, where: string): Address {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) fail(where);
  return getAddress(value);
}

function whole(value: unknown, where: string, positive = false): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < (positive ? 1 : 0)) {
    fail(where);
  }
  return value;
}

function object(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(where);
  return value as Record<string, unknown>;
}

function pool(value: unknown, where: string): ListedPool {
  const p = object(value, where);
  if (typeof p.stableIsToken1 !== "boolean") fail(`${where}.stableIsToken1`);
  return {
    address: address(p.address, `${where}.address`),
    token: address(p.token, `${where}.token`),
    fee: whole(p.fee, `${where}.fee`),
    tickSpacing: whole(p.tickSpacing, `${where}.tickSpacing`, true),
    stableIsToken1: p.stableIsToken1,
  };
}

function chainList(value: unknown, id: string): ChainPoolList {
  const c = object(value, id);
  if (typeof c.stablecoinSymbol !== "string" || c.stablecoinSymbol === "") {
    fail(`${id}.stablecoinSymbol`);
  }
  if (typeof c.minBalance !== "string" || !/^\d+$/.test(c.minBalance)) fail(`${id}.minBalance`);
  if (!Array.isArray(c.pools)) fail(`${id}.pools`);
  return {
    stablecoin: address(c.stablecoin, `${id}.stablecoin`),
    stablecoinSymbol: c.stablecoinSymbol,
    dexFactory: address(c.dexFactory, `${id}.dexFactory`),
    toBlock: whole(c.toBlock, `${id}.toBlock`),
    found: whole(c.found, `${id}.found`),
    minBalance: c.minBalance,
    pools: c.pools.map((p, i) => pool(p, `${id}.pools[${i}]`)),
  };
}

/**
 * The stablecoin pools listed for each chain at build time (inlined by next.config.ts as JSON
 * text), keyed by chain ID; a chain without a list has none.
 */
export function parseLaunchPools(raw: string | undefined): Partial<Record<number, ChainPoolList>> {
  if (!raw) return {};
  const parsed = object(JSON.parse(raw), "the file");
  return Object.fromEntries(
    Object.entries(parsed).map(([id, list]) => {
      if (!/^\d+$/.test(id)) fail(`chain ID "${id}"`);
      return [Number(id), chainList(list, id)];
    }),
  );
}

const lists = parseLaunchPools(process.env.OKEAN_LAUNCH_POOLS);

/** `key`'s list of stablecoin pools as found when this build was made; null without one. */
export function launchPoolsFor(key: NetworkKey): ChainPoolList | null {
  return lists[NETWORKS[key].CHAIN_ID] ?? null;
}
