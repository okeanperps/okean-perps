import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Address, PublicClient } from "viem";
import { zeroAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A mainnet build: Robinhood Chain and Elysium, with the demo markets on their two testnets.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  const build = actual.buildFor("mainnet");
  return {
    ...actual,
    ...build,
    demoNetworkFor: (chainId: number) =>
      build.DEMO_NETWORK_KEYS.find((key) => actual.NETWORKS[key].CHAIN_ID === chainId) ?? null,
  };
});

const state = vi.hoisted(() => ({
  query: "",
  path: "/markets/",
  connection: { status: "disconnected" } as { status: string; chainId?: number; address?: string },
  markets: { isPending: false, isError: false, data: [] as unknown[] },
  demo: [] as unknown[],
  market: { isPending: true, isError: false, data: undefined as unknown, refetch: () => {} },
  switchToSelected: vi.fn(async () => undefined),
  activity: { networks: [] as string[], demo: false },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  usePathname: () => state.path,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/hooks/useWallet", () => ({
  useConnection: () => state.connection,
  useWalletActions: () => ({ switchToSelected: state.switchToSelected }),
}));
vi.mock("@/hooks/useMarkets", () => ({ useChainMarkets: () => state.markets }));
vi.mock("@/hooks/activitySources", () => ({ useActivitySources: () => state.activity }));
// The feed itself is tested on its own; here only where the page puts it matters.
vi.mock("@/components/ActivityFeed", () => ({
  ActivityFeed: ({ sources }: { sources: { demo: boolean } }) => (
    <section aria-label="Happening now">{sources.demo ? "Demo markets · test tokens" : ""}</section>
  ),
}));
vi.mock("@/hooks/useDemoMarkets", () => ({ useDemoMarkets: () => state.demo }));
vi.mock("@/hooks/useLaunchablePools", () => ({
  useLaunchablePools: () => ({
    listed: 0,
    found: 0,
    guarded: undefined,
    tiersError: false,
    isPending: true,
    isError: false,
    data: undefined,
    refetch: async () => undefined,
  }),
}));
vi.mock("@/hooks/useTrade", () => ({
  useTradeMarket: () => state.market,
  useTradeAccount: () => ({ isPending: false, data: { position: null, backer: false } }),
  useTradePreview: () => ({ data: undefined, isError: false }),
  useLiquidationAfter: () => ({}),
}));
vi.mock("@/hooks/useIndexer", () => ({
  useCandles: () => ({ unavailable: true, isPending: false }),
  usePriceUpdates: () => ({ isPending: false, isError: false, data: [] }),
  useMarketTrades: () => ({ unavailable: true }),
}));
vi.mock("@/hooks/useAccount", () => ({
  useUsdcAddress: () => ({ data: undefined }),
  useUsdcFunds: () => ({ data: undefined }),
}));
vi.mock("@/lib/tx", () => ({
  approveUsdc: vi.fn(),
  depositMargin: vi.fn(),
  openTrade: vi.fn(),
  withdrawMargin: vi.fn(),
  closePosition: vi.fn(),
  previewClose: vi.fn(),
  startWindDown: vi.fn(),
  closeExpired: vi.fn(),
  CLOSE_SLIPPAGE_BPS: 100n,
}));
vi.mock("@/hooks/useWindDown", () => ({
  useOpenAccounts: () => ({ isPending: false, unavailable: true }),
}));

import { DemoNetworkFromLink } from "@/components/DemoNetworkFromLink";
import { DocsDemoMarkets } from "@/components/docs/DocsDemoMarkets";
import { TradeView } from "@/components/TradeView";
import type { DemoNetworkState } from "@/hooks/useDemoMarkets";
import type { TradeMarket } from "@/lib/trade";
import { readDemoPools } from "@/lib/demoMarkets";
import { parseDeployments } from "@/lib/deployments";
import { resetMarginTokens } from "@/lib/marginToken";
import { demoLink, DEMO_NETWORK_KEYS, NETWORK_KEYS, NETWORKS } from "@/lib/network";
import {
  pageDemoNetworkKey,
  selectNetwork,
  selectedNetworkKey,
  setPageDemoNetwork,
} from "@/lib/selectedNetwork";
import { marginTokenRead, marketRow, randomAddress, USDC, WAD } from "./fixtures";

const factory = randomAddress();

function demo(
  network: "robinhood-demo" | "elysium-demo",
  over: Partial<DemoNetworkState>,
): DemoNetworkState {
  return { network, markets: [], pools: [], isPending: false, isError: false, ...over };
}

function pool(symbol: string) {
  return { pool: randomAddress(), token: randomAddress(), symbol };
}

function showMarkets() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TradeView factory={factory} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  resetMarginTokens();
  marginTokenRead("tUSDG", "robinhood-demo");
  marginTokenRead("tUSDC", "elysium-demo");
  marginTokenRead("USDG", "robinhood");
  state.query = "";
  state.path = "/markets/";
  state.connection = { status: "disconnected" };
  state.markets = { isPending: false, isError: false, data: [] };
  state.demo = [];
  state.activity = { networks: [], demo: false };
  state.switchToSelected.mockClear();
  localStorage.clear();
});

afterEach(() => {
  act(() => setPageDemoNetwork(null));
});

describe("the demo networks", () => {
  it("are served by a mainnet build for the demo markets, never offered by the switch", () => {
    expect(NETWORK_KEYS).toEqual(["robinhood", "elysium"]);
    expect(DEMO_NETWORK_KEYS).toEqual(["robinhood-demo", "elysium-demo"]);
    expect(NETWORKS["robinhood-demo"].CHAIN_ID).toBe(46630);
    expect(NETWORKS["elysium-demo"].CHAIN_ID).toBe(99801);
    // Pages name them by their chain, never as a testnet.
    for (const key of DEMO_NETWORK_KEYS) {
      const { CHAIN_NAME, CHAIN_LABEL, FAMILY, DEPLOYMENT_LABEL } = NETWORKS[key];
      expect(`${CHAIN_NAME} ${CHAIN_LABEL} ${FAMILY} ${DEPLOYMENT_LABEL}`).not.toMatch(/testnet/i);
    }
    expect(NETWORKS["robinhood-demo"].FAMILY).toBe("Robinhood Chain");
    expect(NETWORKS["elysium-demo"].FAMILY).toBe("Elysium");
  });

  it("read both testnet deployments files, with tUSDG and wrapped ETH on Robinhood Chain", () => {
    const file = (id: number) =>
      JSON.parse(
        readFileSync(resolve(import.meta.dirname, `../../deployments/${id}.json`), "utf8"),
      );
    const robinhood = parseDeployments(file(46630), "robinhood-demo");
    expect(robinhood.contracts.TestUSDG).toMatch(/^0x/);
    expect(robinhood.external.WrappedETH).toMatch(/^0x/);
    expect(parseDeployments(file(99801), "elysium-demo").contracts.TestUSDC).toMatch(/^0x/);
    // Each testnet's own test keys are required.
    const rest = { ...file(46630).contracts };
    delete rest.TestUSDG;
    expect(() => parseDeployments({ ...file(46630), contracts: rest }, "robinhood-demo")).toThrow(
      /TestUSDG/,
    );
  });

  it("are picked for one page by a demo market's link, never remembered", () => {
    selectNetwork("elysium");
    act(() => setPageDemoNetwork("robinhood-demo"));
    expect(selectedNetworkKey()).toBe("robinhood-demo");
    // Only demo networks can be picked this way.
    act(() => setPageDemoNetwork("robinhood"));
    expect(pageDemoNetworkKey()).toBeNull();
    expect(selectedNetworkKey()).toBe("elysium");
    // Picking a network in the switch leaves the demo network.
    act(() => setPageDemoNetwork("elysium-demo"));
    act(() => selectNetwork("robinhood"));
    expect(selectedNetworkKey()).toBe("robinhood");
    expect(localStorage.getItem("okean.network")).toBe("robinhood");
  });

  it("add their chain ID to a market's links, and only theirs", () => {
    const market = randomAddress();
    expect(demoLink(`/markets/?market=${market}`, "robinhood-demo")).toBe(
      `/markets/?market=${market}&chain=46630`,
    );
    expect(demoLink(`/vault/?market=${market}`, "elysium-demo")).toBe(
      `/vault/?market=${market}&chain=99801`,
    );
    expect(demoLink(`/markets/?market=${market}`, "robinhood")).toBe(`/markets/?market=${market}`);
  });
});

describe("a demo market's link", () => {
  it("opens the page on its demo network and asks a connected wallet to switch to it", () => {
    state.query = `market=${randomAddress()}&chain=46630`;
    state.connection = { status: "connected", chainId: 4663, address: randomAddress() };
    render(<DemoNetworkFromLink />);
    expect(selectedNetworkKey()).toBe("robinhood-demo");
    expect(state.switchToSelected).toHaveBeenCalledTimes(1);
  });

  it("leaves a wallet already on that chain, and a disconnected one, alone", () => {
    state.query = `market=${randomAddress()}&chain=99801`;
    state.connection = { status: "connected", chainId: 99801, address: randomAddress() };
    const { unmount } = render(<DemoNetworkFromLink />);
    expect(selectedNetworkKey()).toBe("elysium-demo");
    unmount();
    state.connection = { status: "disconnected" };
    render(<DemoNetworkFromLink />);
    expect(state.switchToSelected).not.toHaveBeenCalled();
  });

  it("is ignored for a chain that is not a demo network, and on other pages", () => {
    state.query = "chain=4663";
    const { unmount } = render(<DemoNetworkFromLink />);
    expect(pageDemoNetworkKey()).toBeNull();
    unmount();
    state.query = "chain=46630";
    state.path = "/portfolio/";
    render(<DemoNetworkFromLink />);
    expect(pageDemoNetworkKey()).toBeNull();
  });
});

describe("the Markets page with demo markets", () => {
  it("lists the demo pools as opening soon, with their chain and margin token and no figures", () => {
    state.demo = [
      demo("robinhood-demo", { pools: [pool("RDEMO1"), pool("RDEMO2")] }),
      demo("elysium-demo", { pools: [pool("EDEMO1")] }),
    ];
    showMarkets();
    const section = screen.getByRole("region", { name: "Demo markets" });
    expect(
      within(section).getByText("Trade with free test tokens. No real funds.", { exact: false }),
    ).toBeTruthy();
    const cards = within(section).getAllByRole("listitem");
    expect(cards.map((card) => card.textContent)).toEqual([
      "RDEMO1Robinhood Chain · tUSDGOpens soon",
      "RDEMO2Robinhood Chain · tUSDGOpens soon",
      "EDEMO1Elysium · tUSDCOpens soon",
    ]);
    // Nothing to trade yet: the pools are not links.
    expect(
      within(section)
        .queryAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["How demo markets work", "Trade them from a quantum account"]);
    // No empty box for the network's own markets, and no section for them until one exists.
    expect(screen.queryByText(/No markets yet/)).toBeNull();
    expect(screen.queryByRole("region", { name: /Markets on/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/testnet/i);
  });

  it("links each demo market to its trade page on its own chain, with its price", () => {
    const market = marketRow({ symbol: "RDEMO1", price: 2n * WAD });
    state.demo = [
      demo("robinhood-demo", { markets: [market], pools: [pool("RDEMO2")] }),
      demo("elysium-demo", { pools: [] }),
    ];
    showMarkets();
    const section = screen.getByRole("region", { name: "Demo markets" });
    const link = within(section).getByRole("link", { name: /RDEMO1/ });
    // Links lose their trailing slash outside the app's router.
    expect(link.getAttribute("href")!.replace("/?", "?")).toBe(
      `/markets?market=${market.address}&chain=46630`,
    );
    expect(link.textContent).toContain("Robinhood Chain · tUSDG");
    expect(link.textContent).toContain("2.00");
    expect(within(section).getByText("RDEMO2").closest("li")!.textContent).toContain("Opens soon");
  });

  it("puts the network's own markets in their own section above the demo markets", () => {
    state.markets = {
      isPending: false,
      isError: false,
      data: [marketRow({ symbol: "REAL", longOpenInterest: 10n * USDC })],
    };
    state.demo = [demo("robinhood-demo", { pools: [pool("RDEMO1")] })];
    showMarkets();
    const real = screen.getByRole("region", { name: "Markets on Robinhood Chain" });
    const demoSection = screen.getByRole("region", { name: "Demo markets" });
    expect(within(real).getByRole("link", { name: /REAL/ }).getAttribute("href")).not.toContain(
      "chain=",
    );
    expect(
      real.compareDocumentPosition(demoSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("puts the demo networks' activity in the Demo markets section when mainnet has no indexer", async () => {
    state.demo = [demo("robinhood-demo", { pools: [pool("RDEMO1")] })];
    state.activity = { networks: ["robinhood-demo", "elysium-demo"], demo: true };
    showMarkets();
    const feed = (await screen.findByText("Demo markets · test tokens")).closest("section")!;
    const demoSection = screen.getByRole("region", { name: "Demo markets" });
    // Inside the Demo markets section, under its heading and above the markets.
    expect(demoSection.contains(feed)).toBe(true);
    const cards = within(demoSection).getByRole("list");
    expect(feed.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("Live activity is not available yet.")).toBeNull();
  });

  it("puts mainnet's own activity under the heading, above the demo markets", async () => {
    state.demo = [demo("robinhood-demo", { pools: [pool("RDEMO1")] })];
    state.activity = { networks: ["robinhood"], demo: false };
    showMarkets();
    const feed = await screen.findByRole("region", { name: "Happening now" });
    const demoSection = screen.getByRole("region", { name: "Demo markets" });
    expect(
      feed.compareDocumentPosition(demoSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("says live activity is not available yet when no indexer is configured", () => {
    showMarkets();
    expect(screen.getByText("Live activity is not available yet.")).toBeTruthy();
  });

  it("says when a demo network does not answer, and still shows the other", () => {
    state.demo = [
      demo("robinhood-demo", { markets: undefined, pools: undefined, isError: true }),
      demo("elysium-demo", { pools: [pool("EDEMO1")] }),
    ];
    showMarkets();
    const section = screen.getByRole("region", { name: "Demo markets" });
    expect(within(section).getByText("EDEMO1")).toBeTruthy();
    expect(section.textContent).toContain(
      "Robinhood Chain did not answer. Its demo markets show as soon as it does.",
    );
  });

  it("says so too when only one of a demo network's reads failed and it has nothing to show", () => {
    state.demo = [
      demo("robinhood-demo", { pools: [pool("RDEMO1")] }),
      demo("elysium-demo", { markets: [], pools: undefined, isError: true }),
    ];
    showMarkets();
    const section = screen.getByRole("region", { name: "Demo markets" });
    expect(section.textContent).toContain(
      "Elysium did not answer. Its demo markets show as soon as it does.",
    );
  });

  it("says which demo network it is still reading, and never calls the list empty meanwhile", () => {
    state.demo = [
      demo("robinhood-demo", { pools: [pool("RDEMO1")] }),
      demo("elysium-demo", { markets: undefined, pools: undefined, isPending: true }),
    ];
    const { unmount } = showMarkets();
    let section = screen.getByRole("region", { name: "Demo markets" });
    expect(within(section).getByText("RDEMO1")).toBeTruthy();
    expect(section.textContent).toContain("Reading the Elysium demo markets…");
    unmount();
    state.demo = [
      demo("robinhood-demo", {}),
      demo("elysium-demo", { markets: undefined, pools: undefined, isPending: true }),
    ];
    showMarkets();
    section = screen.getByRole("region", { name: "Demo markets" });
    expect(section.textContent).not.toContain("show here as soon as they open");
  });

  it("calls an empty list empty, not a chain that did not answer", () => {
    state.demo = [demo("robinhood-demo", {}), demo("elysium-demo", {})];
    showMarkets();
    const section = screen.getByRole("region", { name: "Demo markets" });
    expect(section.textContent).toContain(
      "No markets yet. Demo markets show here as soon as they open.",
    );
    expect(section.textContent).not.toContain("did not answer");
  });
});

describe("a demo market's trade page", () => {
  function demoMarket(): TradeMarket {
    return {
      info: {
        address: randomAddress(),
        index: 0,
        pool: randomAddress(),
        token: randomAddress(),
        adapter: randomAddress(),
        tier: "guarded",
        creator: randomAddress(),
        createdAt: 1n,
        symbol: "RDEMO1",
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
      priceTime: BigInt(Math.floor(Date.now() / 1000)) - 30n,
      priceStatus: "live",
      reference: 2n * WAD,
      moveCapBps: 100n,
      longSize: 0n,
      shortSize: 0n,
      openInterestCap: 5_000n * USDC,
      skewCap: 1_000n * USDC,
      fundingRate: 0n,
      maxLeverageBps: { long: 30_000n, short: 30_000n },
      haircutRatio: WAD,
      tradingFeeBps: 6n,
      minPositionNotional: 10n * USDC,
      windDownOpensAt: null,
    };
  }

  it("says it is a demo, keeps the chain on its vault link and never says testnet", () => {
    act(() => setPageDemoNetwork("robinhood-demo"));
    const market = demoMarket();
    state.query = `market=${market.info.address}&chain=46630`;
    state.market = { isPending: false, isError: false, data: market, refetch: () => {} };
    showMarkets();
    expect(screen.getByRole("heading", { level: 1, name: "RDEMO1 perpetual" })).toBeTruthy();
    expect(screen.getByText("Demo")).toBeTruthy();
    expect(
      screen.getByText(
        "A demo market on Robinhood Chain: trade with free test tokens. No real funds.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Vault" }).getAttribute("href")!.replace("/?", "?"),
    ).toBe(`/vault?market=${market.info.address}&chain=46630`);
    // Amounts are in the demo network's margin token.
    expect(document.body.textContent).toContain("tUSDG");
    expect(document.body.textContent).not.toMatch(/testnet/i);
  });

  it("names its chain without testnet while the chain does not answer", () => {
    act(() => setPageDemoNetwork("elysium-demo"));
    state.query = `market=${randomAddress()}&chain=99801`;
    state.market = { isPending: false, isError: true, data: undefined, refetch: () => {} };
    showMarkets();
    expect(document.body.textContent).toContain("Elysium demo did not answer");
    expect(document.body.textContent).not.toMatch(/testnet/i);
  });
});

describe("the demo pools", () => {
  it("are the seed's launches without a market, read from the launcher", async () => {
    const seed = randomAddress();
    const someone = randomAddress();
    const launches = [
      { token: randomAddress(), pool: randomAddress(), creator: seed },
      { token: randomAddress(), pool: randomAddress(), creator: seed },
      { token: randomAddress(), pool: randomAddress(), creator: someone },
      { token: randomAddress(), pool: randomAddress(), creator: seed },
    ];
    const withMarket = launches[1]!.pool;
    const client = {
      readContract: vi.fn(async ({ functionName, args, address }) => {
        if (functionName === "launchCount") return BigInt(launches.length);
        if (functionName === "launchAt") return launches[Number(args[0])];
        if (functionName === "marketOf")
          return args[0] === withMarket ? randomAddress() : zeroAddress;
        if (functionName === "symbol") {
          return `T${launches.findIndex((l) => l.token === (address as Address))}`;
        }
        throw new Error(functionName);
      }),
    } as unknown as PublicClient;
    const pools = await readDemoPools(client, randomAddress(), randomAddress());
    expect(pools.map((p) => p.symbol)).toEqual(["T0", "T3"]);
    expect(pools.map((p) => p.pool)).toEqual([launches[0]!.pool, launches[3]!.pool]);
  });

  it("are none before anything is launched", async () => {
    const client = {
      readContract: vi.fn(async () => 0n),
    } as unknown as PublicClient;
    expect(await readDemoPools(client, randomAddress(), randomAddress())).toEqual([]);
  });
});

describe("the docs' Demo markets section", () => {
  it("says plainly where they run, with each testnet's details, the faucet and launching", () => {
    const file = (id: number) =>
      JSON.parse(
        readFileSync(resolve(import.meta.dirname, `../../deployments/${id}.json`), "utf8"),
      );
    const robinhood = parseDeployments(file(46630), "robinhood-demo");
    const elysium = parseDeployments(file(99801), "elysium-demo");
    render(
      <DocsDemoMarkets deployments={{ "robinhood-demo": robinhood, "elysium-demo": elysium }} />,
    );
    const text = document.body.textContent!;
    expect(text).toContain("run on Robinhood Chain testnet and Elysium testnet");
    expect(text).toContain("test tokens of no value");
    const table = (name: string) => within(screen.getByRole("table", { name }));
    const row = (name: string, label: string | RegExp) =>
      table(name).getByRole("row", { name: label }).querySelector("td")!.textContent;
    expect(row("Robinhood Chain testnet", /Chain ID/)).toBe("46630");
    expect(row("Robinhood Chain testnet", /RPC/)).toBe("https://rpc.testnet.chain.robinhood.com");
    expect(row("Elysium testnet", /Chain ID/)).toBe("99801");
    expect(row("Elysium testnet", /RPC/)).toBe("https://testnet-rpc.elysium.kinetiq.xyz");
    // The faucets, linked to each testnet's explorer.
    const faucet = table("Robinhood Chain testnet").getByRole("link", {
      name: new RegExp(robinhood.contracts.TestUSDG!),
    });
    expect(faucet.getAttribute("href")).toBe(
      `https://explorer.testnet.chain.robinhood.com/address/${robinhood.contracts.TestUSDG}`,
    );
    expect(row("Elysium testnet", /tUSDC \(TestUSDC\)/)).toContain(elysium.contracts.TestUSDC);
    // Each testnet's gas faucet, as the chain's own documentation publishes it.
    expect(row("Robinhood Chain testnet", /Gas faucet/)).toBe("faucet.testnet.chain.robinhood.com");
    expect(row("Elysium testnet", /Gas faucet/)).toBe("elysium.kinetiq.xyz/testnet-faucet");
    expect(text).toContain(
      "Call claim() on TestUSDG or TestUSDC for 25,000 tUSDG or tUSDC, once every 24 hours per address.",
    );
    expect(text).toContain("Approve up to 21,000 tUSDG or tUSDC to the test token launcher.");
    expect(text).toContain("Call launch().");
    expect(text).toContain("createMarket(pool, 0, stake)");
    // How the demo prices move, with each testnet's timer.
    expect(screen.getByRole("heading", { level: 3, name: "Demo prices" }).id).toBe("demo-prices");
    expect(text).toContain(
      "test pools on Robinhood Chain testnet and Elysium testnet that nobody else trades in",
    );
    expect(text).toContain(
      "about every 10 minutes on Robinhood Chain testnet and every 30 minutes on Elysium testnet",
    );
    expect(text).toContain("within about 1.5% of its start");
    expect(text).toContain("say nothing about any real market or token");
    // No tier number is typed: those are read from the factory in The two tiers.
    expect(text).not.toMatch(/2,000|24 hours old|3x/);
  });
});
