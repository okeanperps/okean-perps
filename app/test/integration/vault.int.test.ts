import { maxUint256 } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testUsdcAbi } from "@/generated/abis";
import { describeError } from "@/lib/errors";
import { marketAbi } from "@/lib/tx";
import {
  readVault,
  readVaults,
  requestStatus,
  sharesForDeposit,
  withdrawalPayout,
} from "@/lib/vault";
import { USDC } from "../fixtures";
import { startChain, type LocalChain, type Signer } from "./anvil";
import { launchTwoMarkets, updatePrice, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;
let provider: Signer;
let trader: Signer;

async function funded(market: `0x${string}`): Promise<Signer> {
  const signer = await chain.newSigner();
  await signer.write(launched.usdc, testUsdcAbi, "claim");
  await signer.write(launched.usdc, testUsdcAbi, "approve", [market, maxUint256]);
  return signer;
}

async function now(): Promise<bigint> {
  return (await chain.publicClient.getBlock()).timestamp;
}

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
  provider = await funded(launched.guardedMarket);
  trader = await funded(launched.guardedMarket);
}, 120_000);

afterAll(() => chain?.stop());

describe("a liquidity provider's way in and out, read as the vault page reads it", () => {
  it("lists both vaults with the creator's stake", async () => {
    const rows = await readVaults(chain.publicClient, launched.factory);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.ok).toBe(true);
      if (row.ok) {
        expect(row.figures.creatorStake).toBeGreaterThan(0n);
        expect(row.figures.lpAssets).toBe(0n);
        expect(row.figures.cooldown).toBe(24n * 3600n);
        expect(row.figures.window).toBe(48n * 3600n);
      }
    }
  });

  it("deposits, requests, waits out the cooldown and withdraws", async () => {
    const market = launched.guardedMarket;
    const me = provider.account.address;
    const read = async () => (await readVault(chain.publicClient, launched.factory, market, me))!;

    let vault = await read();
    const expected = sharesForDeposit(1_000n * USDC, vault.figures);
    await provider.write(market, marketAbi, "depositLiquidity", [1_000n * USDC]);
    vault = await read();
    expect(vault.account!.shares).toBe(expected);
    expect(vault.figures.lpAssets).toBe(1_000n * USDC);
    expect(vault.account!.value).toBe(1_000n * USDC);

    await provider.write(market, marketAbi, "requestWithdrawal", [400n * USDC]);
    vault = await read();
    const request = vault.account!.request!;
    expect(request.shares).toBe(400n * USDC);
    expect(requestStatus(request, await now())).toBe("cooling");

    const early = await provider
      .write(market, marketAbi, "withdrawLiquidity")
      .catch((e: unknown) => e);
    expect(describeError(early)).toMatch(
      /^The withdrawal opens at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\.$/,
    );

    await chain.increaseTime(24 * 3600 + 1);
    await updatePrice(chain, launched.factory, market);
    vault = await read();
    expect(requestStatus(vault.account!.request!, await now())).toBe("open");
    const { payout, capped } = withdrawalPayout(400n * USDC, vault.figures);
    expect(capped).toBe(false);

    await provider.write(market, marketAbi, "withdrawLiquidity");
    vault = await read();
    expect(vault.account!.request).toBeNull();
    expect(vault.account!.shares).toBe(600n * USDC);
    expect(vault.figures.lpAssets).toBe(1_000n * USDC - payout);
  });

  it("explains why an account with margin cannot provide liquidity", async () => {
    await trader.write(launched.guardedMarket, marketAbi, "depositMargin", [10n * USDC]);
    const vault = await readVault(
      chain.publicClient,
      launched.factory,
      launched.guardedMarket,
      trader.account.address,
    );
    expect(vault!.account!.margin).toBe(10n * USDC);
    const error = await trader
      .write(launched.guardedMarket, marketAbi, "depositLiquidity", [10n * USDC])
      .catch((e: unknown) => e);
    expect(describeError(error)).toMatch(/cannot both trade a market and back its vault/);
  });

  it("answers null for an address that is not one of the factory's markets", async () => {
    expect(await readVault(chain.publicClient, launched.factory, launched.usdc)).toBeNull();
  });
});
