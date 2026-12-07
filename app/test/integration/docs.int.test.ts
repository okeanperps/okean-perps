import { maxUint256, type Address } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  marketFactoryAbi,
  perpMarketAbi,
  poolTwapAdapterAbi,
  testTokenLauncherAbi,
  testUsdcAbi,
} from "@/generated/abis";
import { DOCS_TERMS as T } from "@/lib/docsTerms";
import { expectedFill, limitPrice, readTradeMarket } from "@/lib/trade";
import { marketAbi } from "@/lib/tx";
import { USDC, WAD } from "../fixtures";
import { startChain, type LocalChain } from "./anvil";
import { launchTwoMarkets, type Launched } from "./launch";

let chain: LocalChain;
let launched: Launched;
let adapter: Address;

beforeAll(async () => {
  chain = await startChain();
  launched = await launchTwoMarkets(chain);
  const info = await chain.read<{ adapter: Address }>(launched.factory, marketFactoryAbi, "info", [
    launched.standardMarket,
  ]);
  adapter = info.adapter;
}, 120_000);

afterAll(() => chain?.stop());

describe("the rules the docs page quotes", () => {
  it("match the price adapter's constants", async () => {
    const read = (name: string) => chain.read<bigint | number>(adapter, poolTwapAdapterAbi, name);
    expect(BigInt(await read("MARK_WINDOW"))).toBe(T.markWindow);
    expect(BigInt(await read("ENTRY_WINDOW"))).toBe(T.entryWindow);
    expect(await read("ENTRY_BAND_BPS")).toBe(T.entryBandBps);
    expect(await read("MIN_MOVE_CAP_BPS")).toBe(T.minMoveCapBps);
    expect(await read("MAX_MOVE_CAP_BPS")).toBe(T.maxMoveCapBps);
    expect(await read("minUpdateInterval")).toBe(T.minUpdateInterval);
    expect(await read("staleAfter")).toBe(T.staleAfter);
    expect(await read("pauseAfter")).toBe(T.pauseAfter);
  });

  it("match the market's and the factory's constants", async () => {
    const market = launched.standardMarket;
    const read = (name: string) => chain.read<bigint>(market, perpMarketAbi, name);
    expect(await read("TRADING_FEE_BPS")).toBe(T.tradingFeeBps);
    expect(await read("MIN_POSITION_NOTIONAL")).toBe(T.minPositionNotional);
    expect(await read("INSURANCE_TARGET_BPS")).toBe(T.insuranceTargetBps);
    expect(await read("WITHDRAWAL_COOLDOWN")).toBe(T.withdrawalCooldown);
    expect(await read("WITHDRAWAL_WINDOW")).toBe(T.withdrawalWindow);
    expect(
      BigInt(await chain.read<number>(launched.factory, marketFactoryAbi, "HISTORY_WINDOW")),
    ).toBe(T.historyWindow);
  });

  it("match the test dollar faucet's and the test-token launcher's constants", async () => {
    const faucet = (name: string) => chain.read<bigint>(launched.usdc, testUsdcAbi, name);
    expect(await faucet("FAUCET_AMOUNT")).toBe(T.testFaucetAmount);
    expect(await faucet("FAUCET_COOLDOWN")).toBe(T.testFaucetCooldown);
    const launcher = await chain.deploy("TestTokenLauncher", [launched.factory]);
    const read = (name: string) => chain.read<bigint>(launcher, testTokenLauncherAbi, name);
    expect(await read("LAUNCH_USDC")).toBe(T.testLaunchAmount);
    expect(await read("TOKEN_SUPPLY")).toBe(T.testTokenSupply);
  });

  it("split a trading fee as the docs say", async () => {
    const market = launched.standardMarket;
    const trader = await chain.newSigner();
    await trader.write(launched.usdc, testUsdcAbi, "claim");
    await trader.write(launched.usdc, testUsdcAbi, "approve", [market, maxUint256]);
    await trader.write(market, marketAbi, "depositMargin", [500n * USDC]);
    const m = (await readTradeMarket(chain.publicClient, launched.factory, market))!;
    const buy = limitPrice(true, expectedFill(true, m.price, m.reference), 100n);
    await trader.write(market, marketAbi, "trade", [1_000n * WAD, buy]);

    const [event] = await chain.publicClient.getContractEvents({
      address: market,
      abi: perpMarketAbi,
      eventName: "TradingFeeDistributed",
      fromBlock: 0n,
    });
    const { toVault, toInsurance, toTreasury, toCreator } = event!.args as Record<string, bigint>;
    const fee = toVault! + toInsurance! + toTreasury! + toCreator!;
    const share = (bps: bigint) => (fee * bps) / 10_000n;
    expect(fee).toBeGreaterThan(0n);
    expect(toTreasury).toBe(share(T.feeSplitBps.treasury));
    expect(toCreator).toBe(share(T.feeSplitBps.creator));
    // Insurance takes its share only up to its target; the vault takes the rest.
    expect(toInsurance).toBeLessThanOrEqual(share(T.feeSplitBps.insurance));
    expect(toVault).toBeGreaterThanOrEqual(share(T.feeSplitBps.vault));
  });

  it("open closeExpired the documented time after a wind-down starts", async () => {
    const market = launched.guardedMarket;
    await chain.write(market, marketAbi, "startWindDown");
    const started = (await chain.publicClient.getBlock()).timestamp;
    expect(await chain.read<bigint>(market, perpMarketAbi, "closeExpiredOpensAt")).toBe(
      started + T.windDownPeriod,
    );
  });
});
