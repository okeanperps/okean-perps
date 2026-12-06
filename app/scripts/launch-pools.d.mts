// Types for scripts/launch-pools.mjs, which runs as plain JavaScript before each build.
import type { Address } from "viem";

export interface ScannedPool {
  address: Address;
  /** The token the pool pairs with the stablecoin. */
  token: Address;
  fee: number;
  tickSpacing: number;
  stableIsToken1: boolean;
}

export const OUT: string;
export const CHAINS: Record<99801 | 99901 | 4663, { variable: string; rpc: string }>;
export const BUILD_CHAIN_IDS: { testnet: readonly number[]; mainnet: readonly number[] };
export const MIN_TICK_SPACING: number;
export const FIRST_CHUNK: bigint;
export const BALANCE_GROUP: number;

export function scanPools(options: {
  getLogs: (query: {
    address: Address;
    args: { token0?: Address; token1?: Address };
    fromBlock: bigint;
    toBlock: bigint;
  }) => Promise<
    ReadonlyArray<{
      args: { token0: Address; token1: Address; fee: number; tickSpacing: number; pool: Address };
    }>
  >;
  dex: Address;
  stable: Address;
  toBlock: bigint;
  fromBlock?: bigint;
}): Promise<ScannedPool[]>;

export function keepFunded<T extends { address: Address }>(options: {
  pools: readonly T[];
  minimum: bigint;
  balancesOf: (addresses: Address[]) => Promise<readonly bigint[]>;
}): Promise<T[]>;
