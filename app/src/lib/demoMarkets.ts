/**
 * The demo markets' pools: test tokens launched through a demo network's test-token launcher by
 * the account that seeds the demo markets. Their markets are launched a day later, once each
 * pool has been watched for the Guarded tier's age; until then the Markets page lists the pools
 * as opening soon. Markets themselves are read like any other, from the market factory.
 */
import { zeroAddress, type Address, type PublicClient } from "viem";
import { ierc20MetadataAbi, marketFactoryAbi, testTokenLauncherAbi } from "@/generated/abis";

export interface DemoPool {
  pool: Address;
  token: Address;
  /** The token's symbol, or null when its contract does not answer. */
  symbol: string | null;
}

/** Most launches read: the seed makes the first few, right after the deployment. */
export const DEMO_LAUNCHES_SCANNED = 20;

/**
 * The seeded pools of `launcher` that have no market on `factory` yet, oldest first. The seed
 * made the first launches, straight after the deployment, so its account is the first launch's
 * creator; launches by anyone else are not demo pools.
 */
export async function readDemoPools(
  client: PublicClient,
  launcher: Address,
  factory: Address,
): Promise<DemoPool[]> {
  const contract = { address: launcher, abi: testTokenLauncherAbi } as const;
  const count = await client.readContract({ ...contract, functionName: "launchCount" });
  const scanned = Math.min(Number(count), DEMO_LAUNCHES_SCANNED);
  const launches = await Promise.all(
    Array.from({ length: scanned }, (_, i) =>
      client.readContract({ ...contract, functionName: "launchAt", args: [BigInt(i)] }),
    ),
  );
  const seed = launches[0]?.creator.toLowerCase();
  const seeded = launches.filter((launch) => launch.creator.toLowerCase() === seed);
  const pools = await Promise.all(
    seeded.map(async (launch) => {
      const [market, symbol] = await Promise.all([
        client.readContract({
          address: factory,
          abi: marketFactoryAbi,
          functionName: "marketOf",
          args: [launch.pool],
        }),
        client
          .readContract({ address: launch.token, abi: ierc20MetadataAbi, functionName: "symbol" })
          .catch(() => null),
      ]);
      return market === zeroAddress ? [{ pool: launch.pool, token: launch.token, symbol }] : [];
    }),
  );
  return pools.flat();
}
