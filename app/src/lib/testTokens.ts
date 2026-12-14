/**
 * Reads the test USDC faucet and the test-token launcher from the chain: what a claim gives and
 * when an account can claim next, and what a launch costs and which launches an account made.
 */
import type { Address, PublicClient } from "viem";
import { testTokenLauncherAbi, testUsdcAbi } from "@/generated/abis";

/** Latest launches read when looking for an account's own. */
export const LAUNCHES_SCANNED = 50;

export interface FaucetState {
  /** Test USDC per claim. */
  amount: bigint;
  /** Seconds between two claims. */
  cooldown: bigint;
  /** UTC seconds the account can claim from; 0 when it can claim now. */
  nextClaimAt: bigint;
  balance: bigint;
}

export async function readFaucet(
  client: PublicClient,
  usdc: Address,
  account: Address,
): Promise<FaucetState> {
  const token = { address: usdc, abi: testUsdcAbi } as const;
  const [amount, cooldown, nextClaimAt, balance] = await Promise.all([
    client.readContract({ ...token, functionName: "FAUCET_AMOUNT" }),
    client.readContract({ ...token, functionName: "FAUCET_COOLDOWN" }),
    client.readContract({ ...token, functionName: "nextClaimAt", args: [account] }),
    client.readContract({ ...token, functionName: "balanceOf", args: [account] }),
  ]);
  return { amount, cooldown, nextClaimAt, balance };
}

export interface LaunchRecord {
  index: number;
  token: Address;
  pool: Address;
}

export interface LauncherState {
  /** Most test USDC one launch takes. */
  launchUsdc: bigint;
  /** Each test token's whole supply, 18 decimals. */
  supply: bigint;
  count: number;
  /** The account's launches among the latest ones, newest first. */
  mine: LaunchRecord[];
}

export async function readLauncher(
  client: PublicClient,
  launcher: Address,
  account: Address | undefined,
): Promise<LauncherState> {
  const contract = { address: launcher, abi: testTokenLauncherAbi } as const;
  const [launchUsdc, supply, count] = await Promise.all([
    client.readContract({ ...contract, functionName: "LAUNCH_USDC" }),
    client.readContract({ ...contract, functionName: "TOKEN_SUPPLY" }),
    client.readContract({ ...contract, functionName: "launchCount" }),
  ]);
  const total = Number(count);
  let mine: LaunchRecord[] = [];
  if (account && total > 0) {
    const from = Math.max(0, total - LAUNCHES_SCANNED);
    const indexes = Array.from({ length: total - from }, (_, i) => total - 1 - i);
    const launches = await Promise.all(
      indexes.map((i) =>
        client.readContract({ ...contract, functionName: "launchAt", args: [BigInt(i)] }),
      ),
    );
    mine = launches
      .map((l, n) => ({ index: indexes[n]!, token: l.token, pool: l.pool, creator: l.creator }))
      .filter((l) => l.creator.toLowerCase() === account.toLowerCase())
      .map(({ index, token, pool }) => ({ index, token, pool }));
  }
  return { launchUsdc, supply, count: total, mine };
}

export interface TestDollarState {
  /** Test dollars per claim. */
  amount: bigint;
  /** UTC seconds the wallet can claim from; 0 when it can claim now. */
  nextClaimAt: bigint;
  /** The wallet's test dollars. */
  balance: bigint;
  /** The wallet's gas coin on the network, which a claim pays for. */
  gas: bigint;
}

/** A demo or test network's test dollar as `wallet` sees it: its balance, gas and next claim. */
export async function readTestDollar(
  client: PublicClient,
  token: Address,
  wallet: Address,
): Promise<TestDollarState> {
  const contract = { address: token, abi: testUsdcAbi } as const;
  const [amount, nextClaimAt, balance, gas] = await Promise.all([
    client.readContract({ ...contract, functionName: "FAUCET_AMOUNT" }),
    client.readContract({ ...contract, functionName: "nextClaimAt", args: [wallet] }),
    client.readContract({ ...contract, functionName: "balanceOf", args: [wallet] }),
    client.getBalance({ address: wallet }),
  ]);
  return { amount, nextClaimAt, balance, gas };
}
