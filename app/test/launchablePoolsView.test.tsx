import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LaunchablePools } from "@/components/LaunchablePools";
import type { LaunchablePool } from "@/lib/launchablePools";
import type { TierParams } from "@/lib/trade";
import { marginTokenRead, randomAddress, USDC, WAD } from "./fixtures";

const NOW = BigInt(Math.floor(Date.now() / 1000));
const FACTORY = randomAddress();

const GUARDED: TierParams = {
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
};

type Found = {
  listed: number;
  found: number;
  guarded: TierParams | undefined;
  tiersError: boolean;
  isPending: boolean;
  isError: boolean;
  data: { blockTime: bigint; pools: LaunchablePool[] } | undefined;
  refetch: () => Promise<unknown>;
};

const state: { found: Found; connection: { status: string; address?: Address } } = {
  found: {} as Found,
  connection: { status: "disconnected" },
};

vi.mock("@/hooks/useLaunchablePools", () => ({ useLaunchablePools: () => state.found }));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => state.connection }));
const registerPool = vi.fn(async () => "0xhash");
vi.mock("@/lib/tx", () => ({
  registerPool: (...args: unknown[]) => registerPool(...(args as [])),
}));
vi.mock("@/lib/walletLoader", () => ({
  loadWallet: async () => ({
    config: {},
    core: { waitForTransactionReceipt: async () => ({ status: "success" }) },
  }),
}));

function launchable(symbol: string, cost: bigint, stage: LaunchablePool["stage"]): LaunchablePool {
  return {
    pool: randomAddress(),
    token: randomAddress(),
    name: `${symbol} Token`,
    symbol,
    fee: 3000,
    stage,
    moveCost: cost * USDC,
    guardedCap: (cost * USDC) / 4n,
    depthSource: stage.kind === "ready" ? "factory" : "computed",
    twapPrice: 12n * WAD + WAD / 2n,
    history: [
      { time: Number(NOW) - 3600, price: 12n * WAD },
      { time: Number(NOW), price: 13n * WAD },
    ],
  };
}

function show(pools: LaunchablePool[] | undefined, overrides: Partial<Found> = {}) {
  state.found = {
    listed: 90,
    found: 6080,
    guarded: GUARDED,
    tiersError: false,
    isPending: pools === undefined,
    isError: false,
    data: pools && { blockTime: NOW, pools },
    refetch: vi.fn(async () => undefined),
    ...overrides,
  };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <LaunchablePools factory={FACTORY} />
    </QueryClientProvider>,
  );
}

const rows = () =>
  within(screen.getByRole("list", { name: "Pools, deepest first" })).getAllByRole("listitem");

beforeEach(() => {
  marginTokenRead("USDC");
  state.connection = { status: "disconnected" };
  registerPool.mockClear();
});

describe("pools that can become markets", () => {
  it("is labelled as pools, not markets, with the factory's rules in words", () => {
    show([launchable("AAA", 50_000n, { kind: "unregistered" })]);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Pools that can become markets",
    );
    expect(screen.getByText("Not markets")).toBeTruthy();
    expect(screen.getByText(/Nothing here can be traded yet/).textContent).toBe(
      "Nothing here can be traded yet: USDC pools deep enough for a Guarded market.",
    );
    const how = screen.getByText("How a pool becomes a market").closest("details")!.textContent!;
    expect(how).toContain("Uniswap v3 pool pairing a token with USDC");
    expect(how).toContain("1 d watch period starts at registration");
    expect(how).toContain("at least 2,000.00 USDC");
    expect(how).toContain("worked out here as the market factory does");
  });

  it("lists each pool with its price, depth and Guarded cap, in the order read", () => {
    show([
      launchable("DEEP", 132_747n, { kind: "unregistered" }),
      launchable("LESS", 26_267n, { kind: "unregistered" }),
    ]);
    const [first, second] = rows();
    expect(within(first!).getByRole("heading").textContent).toBe("DEEP");
    expect(within(first!).getByText("DEEP Token")).toBeTruthy();
    expect(within(second!).getByRole("heading").textContent).toBe("LESS");
    expect(first!.textContent).toContain("30-minute average price12.5000 USDC");
    expect(first!.textContent).toContain("Cost to move the price 2%132,747.00 USDC");
    expect(first!.textContent).toContain("Guarded open-interest cap33,186.75 USDC");
    expect(within(first!).getByRole("img").getAttribute("aria-label")).toBe(
      "Time-averaged price over the last 2 hours: from 12.0000 to 13.0000 USDC.",
    );
  });

  it("offers to register an unregistered pool, which starts its watch period", async () => {
    const pool = launchable("AAA", 50_000n, { kind: "unregistered" });
    show([pool]);
    const button = screen.getByRole("button", { name: "Register this pool" });
    expect(button).toHaveProperty("disabled", true);
    expect(screen.getByText(/Connect a wallet to register/)).toBeTruthy();
    expect(within(rows()[0]!).getByText(/the figure at launch can be lower\./)).toBeTruthy();
    // The static export adds the trailing slash; the link names the launch page and the token.
    const href = screen.getByRole("link", { name: "Register from the launch page" });
    expect(href.getAttribute("href")!.replace("/launch/?", "/launch?")).toBe(
      `/launch?token=${pool.token}`,
    );
    expect(screen.queryByRole("link", { name: "Launch this market" })).toBeNull();
  });

  it("registers through the wallet when one is connected", async () => {
    state.connection = { status: "connected", address: randomAddress() };
    const pool = launchable("AAA", 50_000n, { kind: "unregistered" });
    show([pool]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Register this pool" }));
    });
    expect(registerPool).toHaveBeenCalledWith(FACTORY, pool.pool, 0);
    expect(await screen.findByText("Pool registered. Its watch period has started.")).toBeTruthy();
  });

  it("counts down while the pool is being watched", () => {
    show([
      launchable("WAIT", 50_000n, {
        kind: "watching",
        registeredAt: NOW - 3_600n,
        readyAt: NOW + 5n * 3_600n,
      }),
    ]);
    const [row] = rows();
    expect(within(row!).getByText("Being watched")).toBeTruthy();
    expect(row!.textContent).toMatch(/Guarded launch opens in 0[45] h \d{2} m \d{2} s/);
    expect(within(row!).queryByRole("button", { name: "Register this pool" })).toBeNull();
    expect(within(row!).queryByRole("link", { name: "Launch this market" })).toBeNull();
  });

  it("opens the launch page with the pool filled in once Guarded can launch", () => {
    const ready = launchable("GO", 80_000n, { kind: "ready", registeredAt: NOW - 90_000n });
    const passed = launchable("NOW", 40_000n, {
      kind: "watching",
      registeredAt: NOW - 86_400n,
      readyAt: NOW - 5n,
    });
    show([ready, passed]);
    const links = screen.getAllByRole("link", { name: "Launch this market" });
    expect(links.map((l) => l.getAttribute("href")!.replace("/launch/?", "/launch?"))).toEqual([
      `/launch?pool=${ready.pool}`,
      `/launch?pool=${passed.pool}`,
    ]);
    expect(screen.getByText("From the market factory's own check.")).toBeTruthy();
  });

  it("shows the deepest six first and the rest on request", () => {
    show(
      Array.from({ length: 8 }, (_, i) =>
        launchable(`P${i}`, BigInt(90_000 - i * 1_000), { kind: "unregistered" }),
      ),
    );
    expect(rows()).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show all 8 pools" }));
    expect(rows()).toHaveLength(8);
  });

  it("says when no pool is deep enough, and invents none", () => {
    show([]);
    expect(screen.getByText(/None of the 90 USDC pools is deep enough/).textContent).toContain(
      "at least 10,000.00 USDC",
    );
    expect(screen.queryByRole("list", { name: "Pools, deepest first" })).toBeNull();
  });

  it("shows nothing when the build found no pools to check", () => {
    const { container } = show(undefined, { listed: 0, isPending: false });
    expect(container.textContent).toBe("");
  });

  it("says it is checking, and offers a retry when the chain does not answer", () => {
    show(undefined);
    expect(screen.getByRole("status").textContent).toMatch(/Checking 90 USDC pools/);
    const refetch = vi.fn(async () => undefined);
    show(undefined, { isPending: false, isError: true, refetch });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
