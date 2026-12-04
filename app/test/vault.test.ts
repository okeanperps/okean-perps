import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import {
  heldShares,
  readVault,
  readVaults,
  requestStatus,
  sharesForDeposit,
  shareValue,
  withdrawalPayout,
  writeOffPending,
  type VaultFigures,
} from "@/lib/vault";
import { randomAddress, USDC, WAD } from "./fixtures";

function figures(overrides: Partial<VaultFigures> = {}): VaultFigures {
  return {
    active: true,
    priceStatus: "live",
    backing: 3_000n * USDC,
    creatorStake: 1_000n * USDC,
    lpAssets: 2_000n * USDC,
    totalShares: 2_000n * USDC,
    navForDeposit: 2_200n * USDC,
    navForWithdrawal: 2_100n * USDC,
    freeCapital: 1_500n * USDC,
    insurance: 40n * USDC,
    insuranceTarget: 50n * USDC,
    traderClaims: 0n,
    haircutRatio: WAD,
    vaultIncome: 0n,
    vaultPaid: 0n,
    cooldown: 86_400n,
    window: 172_800n,
    windDownOpensAt: null,
    ...overrides,
  };
}

describe("share math", () => {
  it("prices a share in USDC, at exactly 1 in an empty vault", () => {
    expect(shareValue(0n, 0n)).toBe(WAD);
    expect(shareValue(2_100n * USDC, 2_000n * USDC)).toBe((105n * WAD) / 100n);
  });

  it("gives a first deposit one share per USDC, and later ones at the deposit value", () => {
    expect(sharesForDeposit(100n * USDC, figures({ totalShares: 0n }))).toBe(100n * USDC);
    // 2,000 shares over 2,200 USDC: 110 USDC buys 100 shares.
    expect(sharesForDeposit(110n * USDC, figures())).toBe(100n * USDC);
    expect(sharesForDeposit(100n * USDC, figures({ navForDeposit: 0n }))).toBeNull();
    expect(sharesForDeposit(1n, figures({ navForDeposit: 10n ** 18n }))).toBeNull();
  });

  it("prices a deposit as the first once liquidity is zero with shares left, as the write-off does", () => {
    const empty = figures({ lpAssets: 0n, totalShares: 2_000n * USDC, navForDeposit: 0n });
    expect(writeOffPending(empty)).toBe(true);
    expect(sharesForDeposit(500n * USDC, empty)).toBe(500n * USDC);
    expect(writeOffPending(figures())).toBe(false);
    expect(writeOffPending(figures({ lpAssets: 0n, totalShares: 0n }))).toBe(false);
  });

  it("drops a request whose shares were written off, and keeps one for shares held", () => {
    expect(heldShares(0n, 0n, 0n, 100n)).toEqual({ request: null, writtenOff: false });
    expect(heldShares(0n, 50n, 1_000n, 100n)).toEqual({ request: null, writtenOff: true });
    expect(heldShares(80n, 50n, 1_000n, 100n)).toEqual({
      request: { shares: 50n, availableAt: 1_000n, closesAt: 1_100n },
      writtenOff: false,
    });
  });

  it("caps a withdrawal at the free capital", () => {
    expect(withdrawalPayout(200n * USDC, figures())).toEqual({
      value: 210n * USDC,
      payout: 210n * USDC,
      capped: false,
    });
    expect(withdrawalPayout(200n * USDC, figures({ freeCapital: 50n * USDC }))).toEqual({
      value: 210n * USDC,
      payout: 50n * USDC,
      capped: true,
    });
  });

  it("follows a request through its wait, its window and its expiry, as the contract does", () => {
    const request = { shares: 1n, availableAt: 1_000n, closesAt: 2_000n };
    expect(requestStatus(request, 999n)).toBe("cooling");
    expect(requestStatus(request, 1_000n)).toBe("open");
    expect(requestStatus(request, 2_000n)).toBe("open");
    expect(requestStatus(request, 2_001n)).toBe("expired");
  });
});

/** A factory with one readable market and one that reverts; every read has a fixed answer. */
function fakeChain(overrides: Record<string, unknown> = {}) {
  const factory = randomAddress();
  const market = randomAddress();
  const broken = randomAddress();
  const adapter = randomAddress();
  const pool = randomAddress();
  const answers: Record<string, unknown> = {
    creatorStake: 1_000n * USDC,
    lpAssets: 2_000n * USDC,
    totalShares: 2_000n * USDC,
    navForDeposit: 2_200n * USDC,
    navForWithdrawal: 2_100n * USDC,
    freeCapital: 1_500n * USDC,
    insurance: 40n * USDC,
    insuranceTarget: 50n * USDC,
    traderClaims: 7n * USDC,
    haircutRatio: WAD,
    vaultIncome: 90n * USDC,
    vaultPaid: 20n * USDC,
    WITHDRAWAL_COOLDOWN: 86_400n,
    WITHDRAWAL_WINDOW: 172_800n,
    sharesOf: 300n * USDC,
    withdrawalRequest: [100n * USDC, 5_000n],
    margin: 0n,
    positions: [0n, 0n, 0n],
    closeExpiredOpensAt: 0n,
    ...overrides,
  };
  const readContract = async ({
    address,
    functionName,
    args = [],
  }: {
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown> => {
    if (address === factory) {
      if (functionName === "marketCount") return 2n;
      if (functionName === "marketAt") return args[0] === 0n ? market : broken;
      if (functionName === "marketOf") return market;
      if (functionName === "info") {
        return {
          pool,
          token: randomAddress(),
          adapter,
          tier: 1,
          creator: randomAddress(),
          maxOpenInterest: 0n,
          createdAt: 1n,
        };
      }
    }
    if (address === broken) throw new Error("execution reverted");
    if (address === adapter && functionName === "status") return 0;
    if (address === market && functionName in answers) return answers[functionName];
    if (functionName === "symbol") return "TKN";
    throw new Error(`unexpected call ${functionName}`);
  };
  return { factory, market, broken, client: { readContract } as unknown as PublicClient };
}

describe("readVault", () => {
  it("reads the vault and the account's shares and request window", async () => {
    const { client, factory, market } = fakeChain();
    const vault = await readVault(client, factory, market, randomAddress());
    expect(vault?.info.tier).toBe("standard");
    expect(vault?.figures).toMatchObject({
      active: true,
      priceStatus: "live",
      backing: 3_000n * USDC,
      traderClaims: 7n * USDC,
      cooldown: 86_400n,
      window: 172_800n,
    });
    expect(vault?.account).toEqual({
      shares: 300n * USDC,
      value: 315n * USDC,
      margin: 0n,
      size: 0n,
      request: { shares: 100n * USDC, availableAt: 5_000n, closesAt: 5_000n + 172_800n },
      writtenOff: false,
    });
  });

  it("reads a written-off balance as zero and the wind-down's opening time", async () => {
    const { client, factory, market } = fakeChain({
      sharesOf: 0n,
      closeExpiredOpensAt: 1_900_000_000n,
    });
    const vault = await readVault(client, factory, market, randomAddress());
    expect(vault?.figures.windDownOpensAt).toBe(1_900_000_000n);
    expect(vault?.account).toMatchObject({
      shares: 0n,
      value: 0n,
      request: null,
      writtenOff: true,
    });
  });

  it("reads no account without one", async () => {
    const { client, factory, market } = fakeChain();
    expect((await readVault(client, factory, market))?.account).toBeNull();
  });

  it("answers null for an address the factory never launched", async () => {
    const { client, factory } = fakeChain();
    expect(await readVault(client, factory, randomAddress())).toBeNull();
  });

  it("fails, rather than answering null, for a market that cannot be read", async () => {
    const { client, factory, broken } = fakeChain();
    await expect(readVault(client, factory, broken)).rejects.toThrow();
  });

  it("lists every vault and keeps a broken one as a row of its own", async () => {
    const { client, factory, market, broken } = fakeChain();
    const rows = await readVaults(client, factory);
    expect(rows.map((r) => (r.ok ? r.info.address : r.address))).toEqual([broken, market]);
    expect(rows.map((r) => r.ok)).toEqual([false, true]);
  });
});
