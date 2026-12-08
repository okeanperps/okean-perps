/**
 * Sends a contract call from a viem wallet client, as the SDK's send() does. The app explains a
 * refused call from the contract's own error where it shows it, so nothing is translated here.
 */
import type { Address, Hash, WalletClient } from "viem";

export type Call = {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: unknown;
};

/** Sends `call` from `wallet`'s account on `wallet`'s chain. */
export async function send(wallet: WalletClient, call: Call): Promise<Hash> {
  const account = wallet.account;
  if (!account) throw new Error("The wallet client has no account: create it with one.");
  return wallet.writeContract({
    ...call,
    account,
    chain: wallet.chain ?? null,
  } as Parameters<WalletClient["writeContract"]>[0]);
}
