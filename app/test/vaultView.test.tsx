import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VaultsView } from "@/components/VaultsView";
import type { VaultPoint } from "@/lib/indexer";
import type { MarketInfo } from "@/lib/markets";
import type { VaultAccount, VaultFigures, VaultRow, VaultState } from "@/lib/vault";
import { randomAddress, USDC, WAD, marginTokenRead } from "./fixtures";

const NOW = BigInt(Math.floor(Date.now() / 1000));

const state: {
  query: string;
  connection: { status: string; address?: Address };
  vaults: { isPending: boolean; isError: boolean; data?: VaultRow[]; refetch: () => void };
  vault: { isPending: boolean; isError: boolean; data?: VaultState | null; refetch: () => void };
  history: { unavailable: boolean; isPending: boolean; data?: { points: VaultPoint[] } };
} = {
  query: "",
  connection: { status: "disconnected" },
  vaults: { isPending: true, isError: false, refetch: () => undefined },
  vault: { isPending: true, isError: false, refetch: () => undefined },
  history: { unavailable: true, isPending: false },
};

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  usePathname: () => "/vault/",
}));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
vi.mock("@/hooks/useVault", () => ({
  useVaults: () => state.vaults,
  useVault: () => state.vault,
  useVaultHistory: () => state.history,
  VAULT_RANGES: { "1h": { label: "7 days", seconds: 1 }, "1d": { label: "90 days", seconds: 1 } },
}));
vi.mock("@/hooks/useAccount", () => ({
  useUsdcAddress: () => ({ data: undefined }),
  useUsdcFunds: () => ({ data: { balance: 5_000n * USDC, allowance: 0n } }),
}));
vi.mock("@/lib/tx", () => ({
  approveUsdc: vi.fn(),
  depositLiquidity: vi.fn(),
  requestWithdrawal: vi.fn(),
  withdrawLiquidity: vi.fn(),
  startWindDown: vi.fn(),
  closeExpired: vi.fn(),
}));
vi.mock("@/hooks/useWindDown", () => ({
  useOpenAccounts: () => ({ isPending: false, unavailable: true }),
}));

function info(overrides: Partial<MarketInfo> = {}): MarketInfo {
  return {
    address: randomAddress(),
    index: 0,
    pool: randomAddress(),
    token: randomAddress(),
    adapter: randomAddress(),
    tier: "guarded",
    creator: randomAddress(),
    createdAt: 1n,
    symbol: "TKN",
    ...overrides,
  };
}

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
    vaultIncome: 90n * USDC,
    vaultPaid: 20n * USDC,
    cooldown: 86_400n,
    window: 172_800n,
    windDownOpensAt: null,
    ...overrides,
  };
}

function mine(overrides: Partial<VaultAccount> = {}): VaultAccount {
  return {
    shares: 0n,
    value: 0n,
    margin: 0n,
    size: 0n,
    request: null,
    writtenOff: false,
    ...overrides,
  };
}

function show() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <VaultsView factory={randomAddress()} />
    </QueryClientProvider>,
  );
}

function showVault(vault: Partial<VaultState> = {}) {
  const market = info();
  state.query = `market=${market.address}`;
  state.vault = {
    isPending: false,
    isError: false,
    refetch: () => undefined,
    data: { info: market, figures: figures(), account: null, ...vault },
  };
  return show();
}

const me = randomAddress();

beforeEach(() => {
  // The margin token as the testnet factory names it, once the page has read it.
  marginTokenRead("USDC");
  state.query = "";
  state.connection = { status: "connected", address: me };
  state.history = { unavailable: true, isPending: false };
});

describe("vault list", () => {
  it("lists every vault with its share value, and keeps an unreadable one", () => {
    const replaced = info({ symbol: "OLD" });
    const broken = randomAddress();
    state.vaults = {
      isPending: false,
      isError: false,
      refetch: () => undefined,
      data: [
        { ok: true, info: info(), figures: figures() },
        { ok: true, info: replaced, figures: figures({ active: false, priceStatus: "paused" }) },
        { ok: false, address: broken, index: 2 },
      ],
    };
    show();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[1]!.textContent).toContain("1.0500");
    expect(within(rows[1]!).getByRole("link", { name: "TKN vault" }).getAttribute("href")).toMatch(
      /^\/vault\/?\?market=0x/,
    );
    expect(rows[2]!.textContent).toContain("Replaced");
    expect(rows[2]!.textContent).toContain("Paused");
    expect(rows[3]!.textContent).toMatch(/Could not be read just now/);
  });

  it("says so when no market has been launched", () => {
    state.vaults = { isPending: false, isError: false, refetch: () => undefined, data: [] };
    show();
    expect(screen.getByText(/no vaults/)).toBeTruthy();
  });
});

describe("one vault", () => {
  it("rejects a bad link and an address the factory never launched", () => {
    state.query = "market=0xnope";
    const { unmount } = show();
    expect(screen.getByRole("alert").textContent).toMatch(/not valid/);
    unmount();
    state.query = `market=${randomAddress()}`;
    state.vault = { isPending: false, isError: false, refetch: () => undefined, data: null };
    show();
    expect(screen.getByRole("alert").textContent).toMatch(/No Okean Perps market was launched/);
  });

  it("shows the capital, the timing read from the contract and the loss order", () => {
    showVault();
    const figure = (label: string) => screen.getByText(label).nextSibling?.textContent;
    expect(figure("Backing")).toBe("3,000.00 USDC");
    expect(figure("Share value to deposit")).toBe("1.1000 USDC");
    expect(figure("Share value to withdraw")).toBe("1.0500 USDC");
    expect(figure("Winners paid now")).toBe("100.00%");
    expect(screen.getByText(/can be taken 1 d later and stays open for 2 d/)).toBeTruthy();
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent?.slice(0, 20))).toEqual([
      "The losing trader’s ",
      "The market’s insuran",
      "The creator’s stake,",
      "Liquidity providers,",
      "Last, winners are pa",
    ]);
    expect(screen.getByText(/Connect a wallet to deposit/)).toBeTruthy();
  });

  it("estimates shares for a deposit and asks for an allowance first", () => {
    showVault({ account: mine() });
    const input = screen.getByLabelText("Deposit (USDC)");
    fireEvent.change(input, { target: { value: "110" } });
    expect(screen.getByText(/You would get about 100.0000 shares/)).toBeTruthy();
    expect(screen.getByText(/first allow the market/)).toBeTruthy();
    expect(screen.getByText(/can never trade this market/)).toBeTruthy();
    // Test USDC has no value: the testnet build's deposit form has no risk notice.
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.change(input, { target: { value: "9000" } });
    fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(screen.getByRole("alert").textContent).toBe("That is more than available.");
  });

  it("explains why an account that trades here cannot deposit", () => {
    showVault({ account: mine({ margin: 5n * USDC }) });
    expect(screen.queryByLabelText("Deposit (USDC)")).toBeNull();
    expect(screen.getByText(/has margin in this market/).textContent).toMatch(
      /one account cannot both trade a market and back it/,
    );
  });

  it("counts down a request, then offers the withdrawal capped by free capital", () => {
    const cooling = { shares: 100n * USDC, availableAt: NOW + 3_700n, closesAt: NOW + 176_500n };
    const { unmount } = showVault({
      account: mine({ shares: 300n * USDC, value: 315n * USDC, request: cooling }),
    });
    expect(screen.getByText(/open for withdrawal at .* in 1 h 1 m/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
    expect(screen.getByText(/A new request replaces the current one/)).toBeTruthy();
    unmount();

    const open = { shares: 100n * USDC, availableAt: NOW - 60n, closesAt: NOW + 172_740n };
    showVault({
      figures: figures({ freeCapital: 50n * USDC }),
      account: mine({ shares: 300n * USDC, value: 315n * USDC, request: open }),
    });
    expect(screen.getByText(/can be withdrawn now/)).toBeTruthy();
    const payout = screen.getByText(/Withdrawing now pays about/);
    expect(payout.textContent).toContain("50.00 USDC");
    expect(payout.textContent).toContain("105.00 USDC");
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("checks the shares asked for against those held", () => {
    showVault({ account: mine({ shares: 300n * USDC, value: 315n * USDC }) });
    fireEvent.click(screen.getAllByRole("button", { name: "Max" })[1]!);
    expect((screen.getByLabelText("Shares to withdraw") as HTMLInputElement).value).toBe("300");
    fireEvent.change(screen.getByLabelText("Shares to withdraw"), {
      target: { value: "300.0000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request withdrawal" }));
    expect(screen.getByRole("alert").textContent).toBe("Shares have at most 6 decimal places.");
  });

  it("leaves out history while the indexer is down", () => {
    showVault();
    expect(screen.queryByRole("heading", { name: "History" })).toBeNull();
  });

  it("charts share value and insurance from the indexer, with a table view", () => {
    const point = (time: number, value: bigint, insurance: bigint): VaultPoint => ({
      time,
      vaultSize: "0",
      creatorStake: "0",
      liquidity: "0",
      totalShares: "0",
      shareValue: value.toString(),
      insurance: insurance.toString(),
      badDebt: "0",
    });
    state.history = {
      unavailable: false,
      isPending: false,
      data: {
        points: [
          point(1_796_300_000, WAD, 10n * USDC),
          point(1_796_303_600, (101n * WAD) / 100n, 12n * USDC),
        ],
      },
    };
    showVault();
    expect(screen.getByRole("heading", { name: "History" })).toBeTruthy();
    const chart = screen.getByRole("img", { name: "Share value (USDC per share)" });
    // The first point's time is in each table view; the crosshair adds it once more.
    const first = () => screen.getAllByText("2026-12-03 12:13 UTC").length;
    const before = first();
    fireEvent.keyDown(chart, { key: "Home" });
    expect(first()).toBe(before + 1);
    const tables = screen.getAllByRole("table", { hidden: true });
    expect(tables.at(-1)!.textContent).toContain("12.00");
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    expect(screen.getByRole("button", { name: "90 days" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});

describe("a vault winding down, and written-off shares", () => {
  it("closes deposits with the reason, and keeps withdrawals", () => {
    showVault({
      figures: figures({ windDownOpensAt: NOW + 3n * 86_400n }),
      account: mine({ shares: 300n * USDC, value: 315n * USDC }),
    });
    expect(screen.getByRole("region", { name: "This market is winding down" })).toBeTruthy();
    expect(screen.getByText(/Deposits are closed: this market is winding down/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Deposit liquidity" })).toBeNull();
    expect(screen.getByRole("form", { name: "Request a withdrawal" })).toBeTruthy();
  });

  it("offers the creator the wind-down here too", () => {
    const market = info({ creator: me });
    state.query = `market=${market.address}`;
    state.vault = {
      isPending: false,
      isError: false,
      refetch: () => undefined,
      data: { info: market, figures: figures(), account: mine() },
    };
    show();
    expect(screen.getByRole("button", { name: "Start wind-down" })).toBeTruthy();
  });

  it("shows written-off shares as zero, with why", () => {
    showVault({ account: mine({ shares: 0n, value: 0n, writtenOff: true }) });
    const figure = (label: string) => screen.getByText(label).nextSibling?.textContent;
    expect(figure("Your shares")).toBe("0.0000");
    expect(figure("Value at withdrawal price")).toBe("0.00 USDC");
    expect(screen.getByText(/were written off when its liquidity fell to zero/)).toBeTruthy();
    expect(screen.queryByText("This account holds no shares in this vault.")).toBeNull();
    expect(screen.queryByRole("form", { name: "Request a withdrawal" })).toBeNull();
  });

  it("explains that a deposit into an emptied vault writes off the old shares", () => {
    showVault({
      figures: figures({ lpAssets: 0n, totalShares: 2_000n * USDC, navForDeposit: 0n }),
      account: mine(),
    });
    fireEvent.change(screen.getByLabelText("Deposit (USDC)"), { target: { value: "50" } });
    expect(screen.getByText(/You would get about 50\.0000 shares\./)).toBeTruthy();
    expect(screen.getByText(/written off when this deposit goes in/)).toBeTruthy();
  });
});
