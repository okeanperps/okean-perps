import { maxUint256 } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testUsdcAbi } from "@/generated/abis";
import { readAccountIn } from "@/lib/account";
import { describeError } from "@/lib/errors";
import { expectedFill, limitPrice, readTradeMarket } from "@/lib/trade";
import { marketAbi } from "@/lib/tx";
import { readVault } from "@/lib/vault";
import { closeExpiredOpen, LIQUIDATION_TERMS } from "@/lib/windDown";
import { USDC, WAD } from "../fixtures";
import { startChain, type LocalChain, type Signer } from "./anvil";
import { launchTwoMarkets, updatePrice, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;
let trader: Signer;
let stranger: Signer;

/** What the page would say about a write: "sent", or the contract's reason in its words. */
const outcome = (write: Promise<void>) => write.then(() => "sent", describeError);

async function latestTime() {
  return (await chain.publicClient.getBlock()).timestamp;
}

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
  trader = await chain.newSigner();
  stranger = await chain.newSigner();
  for (const who of [trader, stranger]) {
    await who.write(launched.usdc, testUsdcAbi, "claim");
    await who.write(launched.usdc, testUsdcAbi, "approve", [launched.guardedMarket, maxUint256]);
  }
}, 120_000);

afterAll(() => chain?.stop());

describe("liquidation terms", () => {
  it("are the market's own constants", async () => {
    const market = launched.guardedMarket;
    expect(await chain.read(market, marketAbi, "LIQUIDATION_FEE_BPS")).toBe(
      LIQUIDATION_TERMS.feeBps,
    );
    expect(await chain.read(market, marketAbi, "LIQUIDATION_BOUNTY_CAP")).toBe(
      LIQUIDATION_TERMS.bountyCap,
    );
    expect(await chain.read(market, marketAbi, "UNDERWATER_BOUNTY")).toBe(
      LIQUIDATION_TERMS.underwaterBounty,
    );
  });
});

describe("a market's wind-down against the real contracts", () => {
  it("runs from creator-only start, through close-only, to anyone closing what is left", async () => {
    const market = launched.guardedMarket;
    const me = trader.account.address;
    const read = () => readTradeMarket(chain.publicClient, launched.factory, market);

    // A long, opened while the market runs.
    await trader.write(market, marketAbi, "depositMargin", [200n * USDC]);
    let m = (await read())!;
    expect(m.windDownOpensAt).toBeNull();
    const buy = limitPrice(true, expectedFill(true, m.price, m.reference), 100n);
    await trader.write(market, marketAbi, "trade", [300n * WAD, buy]);

    // Only the creator can start it.
    expect(await outcome(stranger.write(market, marketAbi, "startWindDown"))).toBe(
      "Only this market's creator can do this.",
    );
    await chain.write(market, marketAbi, "startWindDown");
    const started = await latestTime();
    m = (await read())!;
    expect(m.windDownOpensAt).toBe(started + 7n * 86_400n);
    expect((await readVault(chain.publicClient, launched.factory, market))!.figures).toMatchObject({
      windDownOpensAt: m.windDownOpensAt,
    });
    expect((await readAccountIn(chain.publicClient, me, m.info)).position!.windDownOpensAt).toBe(
      m.windDownOpensAt,
    );
    expect(await outcome(chain.write(market, marketAbi, "startWindDown"))).toBe(
      "This market's wind-down has already started.",
    );

    // Close-only: no adding, no new positions, no liquidity; reducing still works.
    expect(await outcome(trader.write(market, marketAbi, "trade", [10n * WAD, buy]))).toMatch(
      /winding down, so it is close-only/,
    );
    await stranger.write(market, marketAbi, "depositMargin", [100n * USDC]);
    expect(await outcome(stranger.write(market, marketAbi, "trade", [-50n * WAD, 0n]))).toMatch(
      /winding down/,
    );
    const lp = await chain.newSigner();
    await lp.write(launched.usdc, testUsdcAbi, "claim");
    await lp.write(launched.usdc, testUsdcAbi, "approve", [market, maxUint256]);
    expect(await outcome(lp.write(market, marketAbi, "depositLiquidity", [100n * USDC]))).toMatch(
      /winding down/,
    );
    await trader.write(market, marketAbi, "trade", [-100n * WAD, 0n]);
    expect((await readAccountIn(chain.publicClient, me, m.info)).position!.size).toBe(200n * WAD);

    // Nobody else can close it before the seven days are up.
    expect(closeExpiredOpen(m.windDownOpensAt, await latestTime())).toBe(false);
    expect(await outcome(stranger.write(market, marketAbi, "closeExpired", [me]))).toMatch(
      /can be closed by anyone from \d{4}-\d\d-\d\d \d\d:\d\d UTC/,
    );

    // After them, anyone can, and the position is gone.
    await chain.increaseTime(7 * 86_400);
    await updatePrice(chain, launched.factory, market);
    expect(closeExpiredOpen(m.windDownOpensAt, await latestTime())).toBe(true);
    await stranger.write(market, marketAbi, "closeExpired", [me]);
    expect((await readAccountIn(chain.publicClient, me, m.info)).position!.size).toBe(0n);
    expect(await outcome(stranger.write(market, marketAbi, "closeExpired", [me]))).toBe(
      "There is no open position to close.",
    );
  });
});
