import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LaunchView } from "@/components/LaunchView";
import { TestTokensView } from "@/components/TestTokensView";
import type { Tier } from "@/lib/indexer";
import type { FoundPool, TierReadiness } from "@/lib/launch";
import type { TierParams } from "@/lib/trade";
import { randomAddress, USDC, WAD, marginTokenRead } from "./fixtures";

const NOW = BigInt(Math.floor(Date.now() / 1000));
const push = vi.fn();

function params(overrides: Partial<TierParams> = {}): TierParams {
  return {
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
    ...overrides,
  };
}

const TIERS: Record<Tier, TierParams> = {
  guarded: params(),
  standard: params({
    maxLeverage: 5n,
    maintenanceMarginBps: 1000n,
    minCreatorStake: 5000n * USDC,
    minPoolAge: 7n * 86_400n,
    minMoveCost: 50_000n * USDC,
  }),
};

const state: {
  query: string;
  connection: { status: string; address?: Address };
  pools: FoundPool[];
  readiness: TierReadiness[];
  faucet: { isPending: boolean; isError: boolean; data?: unknown };
  launcher: { isPending: boolean; isError: boolean; data?: unknown };
  funds: { balance: bigint; allowance: bigint };
} = {
  query: "",
  connection: { status: "disconnected" },
  pools: [],
  readiness: [],
  faucet: { isPending: true, isError: false },
  launcher: { isPending: true, isError: false },
  funds: { balance: 0n, allowance: 0n },
};

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  usePathname: () => "/launch/",
  useRouter: () => ({ push }),
}));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
vi.mock("@/hooks/useTrade", () => ({
  useTierParams: () => ({ isPending: false, isError: false, data: TIERS }),
}));
vi.mock("@/hooks/useLaunch", () => ({
  useTokenPools: () => ({
    isPending: false,
    isError: false,
    data: { info: { address: randomAddress(), symbol: "NEW", decimals: 18 }, pools: state.pools },
  }),
  useRegisteredToken: () => ({ data: undefined }),
  useTierReadiness: () => ({ isPending: false, isError: false, data: state.readiness }),
  useLauncherCardinality: () => ({ data: 120 }),
}));
vi.mock("@/hooks/useTestTokens", () => ({
  useFaucet: () => state.faucet,
  useLauncher: () => state.launcher,
}));
vi.mock("@/hooks/useAccount", () => ({
  useUsdcAddress: () => ({ data: randomAddress() }),
  useUsdcFunds: () => ({ data: state.funds }),
}));
vi.mock("@/lib/tx", () => ({
  approveUsdc: vi.fn(),
  createMarket: vi.fn(),
  registerPool: vi.fn(),
  claimTestUsdc: vi.fn(),
  launchTestToken: vi.fn(),
}));

function pool(overrides: Partial<FoundPool> = {}): FoundPool {
  return {
    address: randomAddress(),
    fee: 3000,
    usdcBalance: 21_000n * USDC,
    tooFine: false,
    registeredAt: null,
    market: null,
    ...overrides,
  };
}

function wrap(node: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  // The margin token as the testnet factory names it, once the page has read it.
  marginTokenRead("USDC");
  push.mockReset();
  state.query = `token=${randomAddress()}`;
  state.connection = { status: "connected", address: randomAddress() };
  state.funds = { balance: 50_000n * USDC, allowance: 0n };
});

describe("launch page", () => {
  it("shows the tiers as the factory reports them, with HyperCore as coming", () => {
    state.pools = [];
    wrap(<LaunchView factory={randomAddress()} launcher={randomAddress()} />);
    const table = screen.getByRole("table");
    const row = (label: string) =>
      within(table).getByText(label).closest("tr")!.textContent?.replace(label, "");
    expect(row("Largest leverage")).toBe("3x5xNot yet");
    expect(row("Pool watched before launch")).toBe("1 d7 dNot yet");
    expect(within(table).getByText(/HyperCore/).textContent).toContain("Coming");
  });

  it("checks the pasted address before looking it up", () => {
    state.query = "";
    wrap(<LaunchView factory={randomAddress()} launcher={null} />);
    fireEvent.change(screen.getByLabelText("Token address"), { target: { value: "0x12" } });
    fireEvent.click(screen.getByRole("button", { name: "Find pools" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Enter a token address/);
    const token = randomAddress();
    fireEvent.change(screen.getByLabelText("Token address"), {
      target: { value: token.toLowerCase() },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find pools" }));
    expect(push).toHaveBeenCalledWith(`/launch/?token=${token}`);
  });

  it("puts each pool at its step: too fine, register, or already a market", () => {
    const market = randomAddress();
    state.pools = [pool({ fee: 100, tooFine: true }), pool(), pool({ fee: 10000, market })];
    wrap(<LaunchView factory={randomAddress()} launcher={randomAddress()} />);
    const cards = screen
      .getAllByRole("listitem")
      .filter((li) => li.querySelector("h3")?.textContent?.endsWith(" pool"));
    expect(cards).toHaveLength(3);
    expect(cards[0]!.textContent).toMatch(/too fine for a market/);
    expect((within(cards[1]!).getByLabelText(/Price readings/) as HTMLInputElement).value).toBe(
      "120",
    );
    expect(within(cards[1]!).getByRole("button", { name: "Register pool" })).toBeTruthy();
    expect(
      within(cards[2]!).getByRole("link", { name: "Trade this market" }).getAttribute("href"),
    ).toMatch(new RegExp(`market=${market}`));
  });

  it("counts down a registered pool and launches only on a tier that qualifies", () => {
    state.pools = [pool({ registeredAt: NOW - 90_000n })];
    state.readiness = [
      {
        tier: "guarded",
        readyAt: NOW - 3_600n,
        moveCost: 20_000n * USDC,
        maxOpenInterest: 5_000n * USDC,
        reason: null,
      },
      {
        tier: "standard",
        readyAt: NOW + 3_700n,
        moveCost: null,
        maxOpenInterest: null,
        reason: "This tier opens for this pool later.",
      },
    ];
    wrap(<LaunchView factory={randomAddress()} launcher={randomAddress()} />);
    expect(screen.getByText("Qualifies")).toBeTruthy();
    expect(screen.getByText(/Watch period ends at .* in 1 h 1 m/)).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    const stake = screen.getByLabelText("Creator stake (USDC)") as HTMLInputElement;
    expect(stake.value).toBe("2000");
    expect(screen.getByText(/first allow the factory/)).toBeTruthy();
    fireEvent.change(stake, { target: { value: "1999" } });
    fireEvent.click(screen.getByRole("button", { name: "Launch market" }));
    expect(screen.getByRole("alert").textContent).toBe("The stake must be at least 2,000.00 USDC.");
  });
});

describe("test tokens page", () => {
  it("counts down the next faucet claim in UTC", () => {
    state.faucet = {
      isPending: false,
      isError: false,
      data: {
        amount: 25_000n * USDC,
        cooldown: 86_400n,
        nextClaimAt: NOW + 3_700n,
        balance: 0n,
      },
    };
    state.launcher = {
      isPending: false,
      isError: false,
      data: { launchUsdc: 21_000n * USDC, supply: 1_000_000n * WAD, count: 3, mine: [] },
    };
    wrap(<TestTokensView usdc={randomAddress()} launcher={randomAddress()} />);
    expect(screen.getByText(/next claim opens at .* UTC, in 1 h 1 m/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Claim 25,000.00 USDC" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("asks for test USDC before a launch, and links each launch to its pool", () => {
    const launchedPool = randomAddress();
    state.funds = { balance: 100n * USDC, allowance: 0n };
    state.faucet = {
      isPending: false,
      isError: false,
      data: { amount: 25_000n * USDC, cooldown: 86_400n, nextClaimAt: 0n, balance: 100n * USDC },
    };
    state.launcher = {
      isPending: false,
      isError: false,
      data: {
        launchUsdc: 21_000n * USDC,
        supply: 1_000_000n * WAD,
        count: 3,
        mine: [{ index: 2, token: randomAddress(), pool: launchedPool }],
      },
    };
    wrap(<TestTokensView usdc={randomAddress()} launcher={randomAddress()} />);
    expect(screen.getByText(/claim from the faucet first/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Launch a test token" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/OTT3/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Launch a market on its pool" }).getAttribute("href"),
    ).toMatch(new RegExp(`^/launch/?[?]pool=${launchedPool}$`));
  });
});
