import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A mainnet build: the forms that take money carry the risk notice on a real network.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});
vi.mock("@/hooks/useAccount", () => ({
  useUsdcFunds: () => ({ data: { balance: 5_000n * 10n ** 6n, allowance: 0n } }),
}));
vi.mock("@/hooks/useTrade", () => ({
  useTradePreview: () => ({ data: undefined, isError: false }),
  useLiquidationAfter: () => ({}),
}));
vi.mock("@/lib/tx", () => ({
  approveUsdc: vi.fn(),
  depositMargin: vi.fn(),
  openTrade: vi.fn(),
  depositLiquidity: vi.fn(),
  requestWithdrawal: vi.fn(),
  withdrawLiquidity: vi.fn(),
}));

import { OrderPanel } from "@/components/OrderPanel";
import { VaultActions } from "@/components/VaultActions";
import { resetMarginTokens } from "@/lib/marginToken";
import { selectNetwork, setPageDemoNetwork } from "@/lib/selectedNetwork";
import type { TradeMarket } from "@/lib/trade";
import type { VaultAccount, VaultFigures } from "@/lib/vault";
import { marginTokenRead, randomAddress, USDC, WAD } from "./fixtures";

const NOW = BigInt(Math.floor(Date.now() / 1000));

const market: TradeMarket = {
  info: {
    address: randomAddress(),
    index: 0,
    pool: randomAddress(),
    token: randomAddress(),
    adapter: randomAddress(),
    tier: "guarded",
    creator: randomAddress(),
    createdAt: 1n,
    symbol: "TKN",
  },
  params: {
    maxLeverage: 3n,
    maintenanceMarginBps: 1667n,
    skewCapRatioBps: 5000n,
    maxFundingBpsPerHour: 10n,
    maxSkewFeeBps: 50n,
    minCreatorStake: 2000n * USDC,
    liquidationTargetBps: 2500n,
    minPoolAge: 86_400n,
    minMoveCost: 10_000n * USDC,
    openInterestShareBps: 2500n,
    moveCapBps: 100n,
  },
  active: true,
  price: 2n * WAD,
  priceTime: NOW - 30n,
  priceStatus: "live",
  reference: 2n * WAD,
  moveCapBps: 100n,
  longSize: 0n,
  shortSize: 0n,
  openInterestCap: 5_000n * USDC,
  skewCap: 1_000n * USDC,
  fundingRate: 0n,
  maxLeverageBps: { long: 25_000n, short: 30_000n },
  haircutRatio: WAD,
  tradingFeeBps: 6n,
  minPositionNotional: 10n * USDC,
  windDownOpensAt: null,
};

const figures: VaultFigures = {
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
  vaultIncome: 90n * USDC,
  vaultPaid: 20n * USDC,
  cooldown: 86_400n,
  window: 172_800n,
  windDownOpensAt: null,
};

const mine: VaultAccount = {
  shares: 0n,
  value: 0n,
  margin: 0n,
  size: 0n,
  request: null,
  writtenOff: false,
};

function showForms() {
  const account = randomAddress();
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <OrderPanel
        market={market}
        account={account}
        position={null}
        backer={false}
        usdc={randomAddress()}
      />
      <VaultActions
        market={market.info.address}
        account={account}
        usdc={randomAddress()}
        figures={figures}
        mine={mine}
        now={NOW}
      />
    </QueryClientProvider>,
  );
}

const orderForm = () => screen.getByRole("form", { name: "Order" });
const depositForm = () => screen.getByRole("form", { name: "Deposit liquidity" });

beforeEach(() => {
  resetMarginTokens();
  localStorage.clear();
});

afterEach(() => {
  act(() => setPageDemoNetwork(null));
});

describe("the risk notice where money goes in", () => {
  it("sits in the order form and the vault deposit form, naming the margin token", () => {
    marginTokenRead("USDG", "robinhood");
    showForms();
    expect(within(orderForm()).getByRole("note").textContent).toBe(
      "Smart contracts can contain bugs, and leveraged trading can lose all the USDG margin you deposit. Use only what you can afford to lose.",
    );
    expect(within(depositForm()).getByRole("note").textContent).toBe(
      "Smart contracts can contain bugs, and liquidity providers can lose all the USDG they deposit. Use only what you can afford to lose.",
    );
    // Right before the button that sends the money.
    for (const form of [orderForm(), depositForm()]) {
      const note = within(form).getByRole("note");
      const button = within(form).getByRole("button", { name: /Buy \/ Long|^Deposit$/ });
      expect(note.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("names no token until the factory has been read, on either real network", () => {
    act(() => selectNetwork("elysium"));
    showForms();
    expect(within(orderForm()).getByRole("note").textContent).toContain(
      "can lose all the margin you deposit",
    );
    expect(within(depositForm()).getByRole("note").textContent).toContain(
      "liquidity providers can lose all they deposit",
    );
  });

  it("is left off a demo market's forms, which use test tokens of no value", () => {
    marginTokenRead("tUSDG", "robinhood-demo");
    act(() => setPageDemoNetwork("robinhood-demo"));
    showForms();
    expect(screen.queryByRole("note")).toBeNull();
    expect(orderForm()).toBeTruthy();
    expect(depositForm()).toBeTruthy();
  });
});
