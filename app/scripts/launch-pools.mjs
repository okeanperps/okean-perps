// Lists, for each chain of the build that has a deployments file, the Uniswap v3 pools that could
// become markets: pools pairing a token with the market factory's stablecoin on the DEX factory it
// accepts, found in that factory's PoolCreated logs, and written to src/generated/launch-pools.json.
// Runs before every build, so the list is fresh each time; the app reads each pool's state live.
//
// Two things are settled here because the browser could not check thousands of pools:
// - Pools whose tick spacing the market factory refuses (under 10) are left out; it never changes.
// - Pools holding less than half the Guarded tier's minimum move cost in the stablecoin are left
//   out. Moving a price 2% costs about what the pool holds in the stablecoin within 2% below its
//   price (99% of it), so such a pool cannot pass the factory's depth check; half leaves room for
//   the price to drift from its average. A pool that deepens after the build is listed at the next.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { createPublicClient, erc20Abi, getAddress, http, parseAbi, parseAbiItem } from "viem";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = resolve(APP, "src/generated/launch-pools.json");

/** Each chain's RPC variable and the RPC used without one, as src/lib/env.ts and network.ts have them. */
export const CHAINS = {
  99801: {
    variable: "NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL",
    rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
  },
  99901: { variable: "NEXT_PUBLIC_ELYSIUM_RPC_URL", rpc: "https://rpc.elysium.kinetiq.xyz" },
  4663: {
    variable: "NEXT_PUBLIC_ROBINHOOD_RPC_URL",
    rpc: "https://rpc.mainnet.chain.robinhood.com",
  },
};
export const BUILD_CHAIN_IDS = { testnet: [99801], mainnet: [4663, 99901] };

/** PoolBand.MIN_TICK_SPACING. */
export const MIN_TICK_SPACING = 10;
/** Blocks per log request to start with; halved while the RPC refuses a range. */
export const FIRST_CHUNK = 5_000_000n;
const SMALLEST_CHUNK = 1_000n;
/** MarketTiers.Tier.Guarded. */
const GUARDED = 0;

export const POOL_CREATED = parseAbiItem(
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)",
);
const FACTORY_ABI = parseAbi([
  "function usdc() view returns (address)",
  "function dexFactory() view returns (address)",
  "struct Params { uint256 maxLeverage; uint256 maintenanceMarginBps; uint256 skewCapRatioBps; uint256 maxFundingBpsPerHour; uint256 maxSkewFeeBps; uint256 minCreatorStake; uint256 liquidationTargetBps; uint256 minPoolAge; uint256 minMoveCost; uint256 openInterestShareBps; uint256 moveCapBps; }",
  "function tierParams(uint8 tier) pure returns (Params)",
]);

/**
 * Every pool `dex` created with `stable` on either side, from `fromBlock` to `toBlock`, in chunks:
 * an RPC that refuses a range (too many blocks or logs) gets half of it, down to SMALLEST_CHUNK.
 * Each comes with its token, fee and tick spacing from the log; sorted by address, no duplicates.
 */
export async function scanPools({ getLogs, dex, stable, toBlock, fromBlock = 0n }) {
  const stableAddress = getAddress(stable);
  const found = new Map();
  let chunk = FIRST_CHUNK;
  let from = fromBlock;
  while (from <= toBlock) {
    const to = from + chunk - 1n > toBlock ? toBlock : from + chunk - 1n;
    let logs;
    try {
      logs = (
        await Promise.all(
          [{ token0: stableAddress }, { token1: stableAddress }].map((args) =>
            getLogs({ address: dex, event: POOL_CREATED, args, fromBlock: from, toBlock: to }),
          ),
        )
      ).flat();
    } catch (error) {
      if (chunk <= SMALLEST_CHUNK) throw error;
      chunk /= 2n;
      continue;
    }
    for (const { args } of logs) {
      if (args.tickSpacing < MIN_TICK_SPACING) continue;
      const stableIsToken1 = getAddress(args.token1) === stableAddress;
      const pool = getAddress(args.pool);
      found.set(pool.toLowerCase(), {
        address: pool,
        token: getAddress(stableIsToken1 ? args.token0 : args.token1),
        fee: Number(args.fee),
        tickSpacing: Number(args.tickSpacing),
        stableIsToken1,
      });
    }
    from = to + 1n;
  }
  return [...found.values()].sort((a, b) =>
    a.address.toLowerCase().localeCompare(b.address.toLowerCase()),
  );
}

/** Pools whose balances one read covers; groups go one after another, so an RPC is not flooded. */
export const BALANCE_GROUP = 500;

/**
 * The pools in `pools` holding at least `minimum` of the stablecoin. `balancesOf` reads one group's
 * balances, in order.
 */
export async function keepFunded({ pools, minimum, balancesOf }) {
  const kept = [];
  for (let i = 0; i < pools.length; i += BALANCE_GROUP) {
    const group = pools.slice(i, i + BALANCE_GROUP);
    const balances = await balancesOf(group.map((p) => p.address));
    kept.push(...group.filter((_, j) => balances[j] >= minimum));
  }
  return kept;
}

/** The usual Multicall3 address, deployed on both mainnets; checked before use. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** Reads stablecoin balances at `blockNumber`: many per call through Multicall3 where it exists. */
async function balanceReader(client, stable, blockNumber) {
  const code = await client.getCode({ address: MULTICALL3, blockNumber });
  const call = (pool) => ({
    address: stable,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [pool],
  });
  if (code && code !== "0x") {
    return (pools) =>
      client.multicall({
        multicallAddress: MULTICALL3,
        contracts: pools.map(call),
        allowFailure: false,
        batchSize: 0,
        blockNumber,
      });
  }
  return async (pools) => {
    const balances = [];
    for (const pool of pools)
      balances.push(await client.readContract({ ...call(pool), blockNumber }));
    return balances;
  };
}

function deploymentsFor(build, chainId) {
  const path =
    (build === "testnet" && process.env.DEPLOYMENTS_FILE) ||
    resolve(APP, `../deployments/${chainId}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

async function main() {
  // The same .env files `next build` reads, so the scan uses the build's RPCs.
  nextEnv.loadEnvConfig(APP, false, {
    info: () => {},
    error: (...lines) => process.stderr.write(`${lines.join(" ")}\n`),
  });
  const build = process.env.NEXT_PUBLIC_NETWORK || "testnet";
  const chainIds = BUILD_CHAIN_IDS[build];
  if (!chainIds) throw new Error(`NEXT_PUBLIC_NETWORK must be testnet or mainnet, not "${build}".`);

  const out = {};
  for (const chainId of chainIds) {
    const deployments = deploymentsFor(build, chainId);
    if (!deployments) continue;
    const { variable, rpc } = CHAINS[chainId];
    const client = createPublicClient({
      transport: http(process.env[variable] || rpc, { retryCount: 6, retryDelay: 1_000 }),
    });
    const remote = await client.getChainId();
    if (remote !== chainId) throw new Error(`${variable} serves chain ${remote}, not ${chainId}.`);
    const factory = deployments.contracts.MarketFactory;
    const read = (functionName, args) =>
      client.readContract({ address: factory, abi: FACTORY_ABI, functionName, args });
    // The factory's own stablecoin, DEX factory and Guarded numbers, so the list matches its rules.
    const [stable, dex, guarded, toBlock] = await Promise.all([
      read("usdc"),
      read("dexFactory"),
      read("tierParams", [GUARDED]),
      client.getBlockNumber(),
    ]);
    const all = await scanPools({ getLogs: (a) => client.getLogs(a), dex, stable, toBlock });
    const minBalance = guarded.minMoveCost / 2n;
    const pools = await keepFunded({
      pools: all,
      minimum: minBalance,
      balancesOf: await balanceReader(client, stable, toBlock),
    });
    // Pages are prerendered naming the stablecoin as its token does; the app reads it again live.
    const stablecoinSymbol = await client.readContract({
      address: stable,
      abi: erc20Abi,
      functionName: "symbol",
      blockNumber: toBlock,
    });
    out[chainId] = {
      stablecoin: getAddress(stable),
      stablecoinSymbol,
      dexFactory: getAddress(dex),
      toBlock: Number(toBlock),
      found: all.length,
      minBalance: minBalance.toString(),
      pools,
    };
    process.stdout.write(
      `Chain ${chainId}: ${pools.length} of ${all.length} stablecoin pools hold enough to list, up to block ${toBlock}.\n`,
    );
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const detail = [error.shortMessage ?? error.message, error.details, error.url].filter(Boolean);
    process.stderr.write(`Could not list the stablecoin pools: ${detail.join(" ")}\n`);
    process.exit(1);
  });
}
