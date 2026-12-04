/**
 * The chart's fallback while the indexer is down: a market's accepted price updates read from
 * its adapter's own events over the latest blocks, in chunks small enough for the RPC.
 */
import type { Address, PublicClient } from "viem";
import { poolTwapAdapterAbi } from "@/generated/abis";

/** Blocks per log request. */
export const LOG_CHUNK = 2_000n;
/** Chunks read, newest first: the latest 20,000 blocks. */
export const LOG_CHUNKS = 10;

export interface PricePoint {
  /** UTC seconds the price refers to. */
  time: number;
  price: bigint;
}

export async function readPriceUpdates(
  client: PublicClient,
  adapter: Address,
): Promise<PricePoint[]> {
  const head = await client.getBlockNumber();
  const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
  for (let i = 0; i < LOG_CHUNKS; i++) {
    const toBlock = head - BigInt(i) * LOG_CHUNK;
    if (toBlock < 0n) break;
    const fromBlock = toBlock - LOG_CHUNK + 1n;
    ranges.push({ fromBlock: fromBlock < 0n ? 0n : fromBlock, toBlock });
  }
  const chunks = await Promise.all(
    ranges.map((range) =>
      client.getContractEvents({
        address: adapter,
        abi: poolTwapAdapterAbi,
        eventName: "PriceUpdated",
        ...range,
      }),
    ),
  );
  const points = chunks
    .flat()
    .map((log) => ({ time: Number(log.args.priceTime ?? 0n), price: log.args.acceptedPrice ?? 0n }))
    .filter((p) => p.time > 0 && p.price > 0n);
  points.sort((a, b) => a.time - b.time);
  // One point per second the price refers to, the last update winning.
  return points.filter((p, i) => i === points.length - 1 || points[i + 1]!.time !== p.time);
}
