/**
 * Gas for a call that makes another call inside it, as a quantum account does: the inner call gets
 * only 63/64 of the gas left, so a limit estimated to the last unit can starve it once the chain
 * has moved on by a block. Such writes are sent with a quarter more than the estimate.
 */
import { encodeFunctionData, type Abi, type Hash } from "viem";
import { walletTurn } from "./rpc";
import { selectedNetworkKey } from "./selectedNetwork";
import type { Wallet } from "./walletLoader";

/** Extra gas over the estimate, as a fraction: a quarter. */
export const GAS_ROOM_DIVISOR = 4n;

/** The limit for an estimate of `estimate`: a quarter more. */
export function withRoom(estimate: bigint): bigint {
  return estimate + estimate / GAS_ROOM_DIVISOR;
}

/** Sends a simulated write with room above its gas estimate. */
export async function writeWithGasRoom(
  { config, core }: Wallet,
  // The request simulateContract returned, for any contract: its fields are read below.
  request: unknown,
): Promise<Hash> {
  const { abi, functionName, args, address, chainId, account } = request as unknown as {
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
    address: `0x${string}`;
    chainId?: number;
    account?: { address: `0x${string}` } | `0x${string}`;
  };
  const data = encodeFunctionData({ abi, functionName, args });
  const estimate = await core.estimateGas(config, {
    chainId,
    to: address,
    data,
    account: typeof account === "object" ? account.address : account,
  } as Parameters<typeof core.estimateGas>[1]);
  // The wallet's own calls to send it go through the same RPC as the page's.
  await walletTurn(selectedNetworkKey());
  return core.writeContract(config, {
    ...(request as object),
    gas: withRoom(estimate),
  } as Parameters<typeof core.writeContract>[1]);
}
