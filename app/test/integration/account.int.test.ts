import { getAddress, maxUint256 } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testUsdcAbi } from "@/generated/abis";
import { readAccount } from "@/lib/account";
import { describeError } from "@/lib/errors";
import { setMarginToken } from "@/lib/marginToken";
import { readMarginToken } from "@/lib/marginTokenRead";
import { DEFAULT_NETWORK } from "@/lib/network";
import { marketAbi, previewClose } from "@/lib/tx";
import { USDC, WAD } from "../fixtures";
import { startChain, type LocalChain, type Signer } from "./anvil";
import { launchTwoMarkets, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;
let trader: Signer;

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
  // A trader of its own: the market's creator backs the vault and cannot trade on it.
  trader = await chain.newSigner();
  await trader.write(launched.usdc, testUsdcAbi, "claim");
  await trader.write(launched.usdc, testUsdcAbi, "approve", [launched.guardedMarket, maxUint256]);
  // As the page does: messages name the margin token the factory reports.
  setMarginToken(DEFAULT_NETWORK, await readMarginToken(chain.publicClient, launched.factory));
}, 120_000);

afterAll(() => chain?.stop());

describe("the margin token", () => {
  it("is read from the factory, with the symbol and decimals the token reports", async () => {
    expect(await readMarginToken(chain.publicClient, launched.factory)).toEqual({
      address: getAddress(launched.usdc),
      symbol: "tUSDC",
      decimals: 6,
    });
  });
});

describe("an account's way in and out, read as the portfolio reads it", () => {
  it("shows margin, then a position, then closes and withdraws everything", async () => {
    const market = launched.guardedMarket;
    const me = trader.account.address;
    const read = () => readAccount(chain.publicClient, launched.factory, me);

    expect((await read()).positions).toEqual([]);

    await trader.write(market, marketAbi, "depositMargin", [500n * USDC]);
    let state = await read();
    expect(state.positions).toHaveLength(1);
    expect(state.positions[0]).toMatchObject({ size: 0n, margin: 500n * USDC });

    await trader.write(market, marketAbi, "trade", [100n * WAD, maxUint256]);
    state = await read();
    const open = state.positions[0]!;
    expect(open.size).toBe(100n * WAD);
    expect(open.priceStatus).toBe("live");
    expect(open.liquidatable).toBe(false);
    expect(open.equity).toBeGreaterThan(0n);
    expect(open.withdrawable).toBeLessThan(open.margin);

    const preview = await previewClose(chain.publicClient, market, me, open.size);
    expect(preview.fillPrice).toBeGreaterThan((WAD * 98n) / 100n);
    expect(preview.fillPrice).toBeLessThan((WAD * 102n) / 100n);
    expect(preview.limitPrice).toBe((preview.fillPrice * 9_900n) / 10_000n);
    expect(preview.tradingFee).toBeGreaterThan(0n);

    await trader.write(market, marketAbi, "close", [preview.limitPrice]);
    state = await read();
    const closed = state.positions[0]!;
    expect(closed.size).toBe(0n);
    expect(closed.withdrawable).toBe(closed.margin);

    await trader.write(market, marketAbi, "withdrawMargin", [closed.withdrawable]);
    expect((await read()).positions).toEqual([]);
  });

  it("explains in plain words why the creator cannot post margin", async () => {
    const error = await chain
      .write(launched.guardedMarket, marketAbi, "depositMargin", [1n * USDC])
      .catch((e: unknown) => e);
    expect(describeError(error)).toMatch(/cannot both trade a market and back its vault/);
  });

  it("explains a withdrawal larger than the free margin, as the contract reports it", async () => {
    await trader.write(launched.guardedMarket, marketAbi, "depositMargin", [10n * USDC]);
    const error = await trader
      .write(launched.guardedMarket, marketAbi, "withdrawMargin", [11n * USDC])
      .catch((e: unknown) => e);
    expect(describeError(error)).toBe(
      "You can withdraw at most 10.00 tUSDC from this market right now.",
    );
  });
});
