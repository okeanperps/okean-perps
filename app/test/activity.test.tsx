import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityItem, ActivityPage } from "@/lib/indexer";
import { marginTokenRead, marketRow, randomAddress } from "./fixtures";

const WAD = 10n ** 18n;
const NOW = Math.floor(Date.now() / 1000);
const TX = `0x${"ab".repeat(32)}` as const;

const pepe = marketRow({ symbol: "PEPE" });
const chain = { data: [pepe] as unknown[] };

vi.mock("@/hooks/useMarkets", () => ({ useChainMarkets: () => chain }));

/** One answer of `/v1/activity`, as the API gives it. */
function page(activity: ActivityItem[], next: string | null = null): ActivityPage {
  return { activity, next, indexedBlock: 31, indexedTime: NOW };
}

const launch: ActivityItem = {
  kind: "launch",
  market: pepe.address,
  block: 30,
  time: NOW - 5,
  txHash: TX,
  logIndex: 0,
  token: pepe.token,
  pool: randomAddress(),
  tier: "standard",
  creator: randomAddress(),
};
const buy: ActivityItem = {
  kind: "trade",
  market: pepe.address,
  block: 29,
  time: NOW - 120,
  txHash: TX,
  logIndex: 1,
  account: randomAddress(),
  sizeDelta: String(25n * WAD),
  price: String(2n * WAD),
  notional: "50000000",
};
const sell: ActivityItem = {
  ...buy,
  logIndex: 2,
  time: NOW - 7_200,
  sizeDelta: String(-3n * WAD),
  notional: "6000000",
};
const liquidation: ActivityItem = {
  kind: "liquidation",
  market: pepe.address,
  block: 27,
  time: NOW - 3 * 86_400,
  txHash: TX,
  logIndex: 3,
  account: randomAddress(),
  liquidator: randomAddress(),
  sizeClosed: String(-4n * WAD),
  price: String(WAD),
  fee: "1500000",
  bounty: "750000",
  insuranceBounty: "0",
};

/** Loads the feed against an indexer at `url` ("" for none) answering `answer`. */
async function loadFeed(url: string, answer: () => Response | Promise<Response>) {
  vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", url);
  vi.resetModules();
  const fetchMock = vi.fn(async (_url: string) => answer());
  vi.stubGlobal("fetch", fetchMock);
  const { marginTokenRead: read } = await import("./fixtures");
  read("USDC");
  const feed = await import("@/components/ActivityFeed");
  const strip = await import("@/components/ActivityStrip");
  return { ...feed, ...strip, fetchMock };
}

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const json = (body: unknown) => () => new Response(JSON.stringify(body));

beforeEach(() => {
  marginTokenRead("USDC");
  focusManager.setFocused(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

describe("happening now", () => {
  it("lists launches, trades and liquidations with size, amount, time and the transaction", async () => {
    const { ActivityFeed, fetchMock } = await loadFeed(
      "http://indexer.example.com",
      json(page([launch, buy, sell, liquidation], "cursor-1")),
    );
    render(wrap(<ActivityFeed factory={randomAddress()} place="markets" />));
    const list = await screen.findByRole("list", { name: /latest launches/i });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);

    expect(items[0]?.textContent).toMatch(/New market\s*PEPE/);
    expect(items[0]?.textContent).toContain("Standard tier");
    expect(items[0]?.textContent).toContain("just now");
    expect(items[1]?.textContent).toMatch(/Buy\s*PEPE/);
    expect(items[1]?.textContent).toContain("25.0000 · 50.00 USDC");
    expect(items[1]?.textContent).toContain("2 m ago");
    expect(items[2]?.textContent).toMatch(/Sell\s*PEPE/);
    expect(items[2]?.textContent).toContain("3.0000 · 6.00 USDC");
    expect(items[2]?.textContent).toContain("2 h ago");
    expect(items[3]?.textContent).toMatch(/Liquidation\s*PEPE/);
    expect(items[3]?.textContent).toContain("4.0000 · fee 1.50 USDC");
    expect(items[3]?.textContent).toContain("3 d ago");

    // Each item links to its transaction on the network's explorer.
    const link = within(items[1]!).getByRole("link", { name: /transaction on the/i });
    expect(link.getAttribute("href")).toBe(`https://elysium.kinetiq.xyz/testnet-explorer/tx/${TX}`);
    // The figures are the testnet's, and say so.
    expect(screen.getByText("Testnet figures")).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://indexer.example.com/v1/activity?limit=12");
  });

  it("names a market it does not know yet by its token address", async () => {
    const token = randomAddress();
    const unknown = { ...launch, market: randomAddress(), token } as ActivityItem;
    const liq = { ...liquidation, fee: null } as ActivityItem;
    const { ActivityFeed } = await loadFeed(
      "http://indexer.example.com",
      json(page([unknown, liq])),
    );
    render(wrap(<ActivityFeed factory={randomAddress()} place="markets" />));
    const items = await screen.findAllByRole("listitem");
    expect(items[0]?.textContent).toContain(`${token.slice(0, 6)}…${token.slice(-4)}`);
    // A liquidation without a fee shows the size alone.
    expect(items[1]?.textContent).toMatch(/4\.0000\s*\d+ d ago/);
    expect(items[1]?.textContent).not.toContain("fee");
  });

  it("shows very large sizes and amounts in full, without rounding through floats", async () => {
    const big = {
      ...buy,
      sizeDelta: "123456789012345678901234567890123456789",
      notional: "98765432109876543210987654321",
    } as ActivityItem;
    const { ActivityFeed } = await loadFeed("http://indexer.example.com", json(page([big])));
    render(wrap(<ActivityFeed factory={randomAddress()} place="markets" />));
    const item = await screen.findByRole("listitem");
    expect(item?.textContent).toContain(
      "123,456,789,012,345,678,901.2346 · 98,765,432,109,876,543,210,987.65 USDC",
    );
  });

  it("says so when nothing has happened yet", async () => {
    const { ActivityFeed } = await loadFeed("http://indexer.example.com", json(page([])));
    render(wrap(<ActivityFeed factory={randomAddress()} place="home" />));
    expect(await screen.findByText("No launches, trades or liquidations yet.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("without an indexer shows nothing on the home page and a line on markets", async () => {
    const { ActivityStrip, fetchMock } = await loadFeed("", json(page([launch])));
    const { container } = render(wrap(<ActivityStrip factory={randomAddress()} place="home" />));
    expect(container.innerHTML).toBe("");
    render(wrap(<ActivityStrip factory={randomAddress()} place="markets" />));
    expect(screen.getByText("Live activity is not available yet.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("when the indexer is down, hides on the home page and says so on markets", async () => {
    const down = () => new Response("{}", { status: 503 });
    const { ActivityFeed } = await loadFeed("http://indexer.example.com", down);
    const home = render(wrap(<ActivityFeed factory={randomAddress()} place="home" />));
    render(wrap(<ActivityFeed factory={randomAddress()} place="markets" />));
    expect(
      await screen.findByText(/comes from the indexer, which is unavailable right now/, undefined, {
        timeout: 4_000,
      }),
    ).toBeTruthy();
    expect(home.container.innerHTML).toBe("");
  });

  it("polls about every 15 s, and not while the tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { ActivityFeed, fetchMock } = await loadFeed(
      "http://indexer.example.com",
      json(page([buy])),
    );
    const { ACTIVITY_POLL_MS } = await import("@/hooks/useActivity");
    expect(ACTIVITY_POLL_MS).toBe(15_000);
    render(wrap(<ActivityFeed factory={randomAddress()} place="markets" />));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    // Hidden: no polls, however long it stays hidden.
    act(() => focusManager.setFocused(false));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks each network's own indexer", async () => {
    // A mainnet build serves the demo networks too, each with its own indexer.
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL", "http://robinhood-demo.example.com");
    const { getActivity, fetchMock } = await loadFeed(
      "http://indexer.example.com",
      json(page([])),
    ).then(async (loaded) => ({ ...loaded, ...(await import("@/lib/indexer")) }));
    await getActivity(undefined, "robinhood-demo", "cursor-1", 5);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://robinhood-demo.example.com/v1/activity?limit=5&before=cursor-1",
    );
  });
});

describe("explorer and time helpers", () => {
  it("links a transaction beside the explorer's address pages", async () => {
    const { NETWORKS, explorerTxUrl } = await import("@/lib/network");
    expect(explorerTxUrl(NETWORKS.elysium, TX)).toBe(`https://elysium.kinetiq.xyz/tx/${TX}`);
    expect(explorerTxUrl(NETWORKS["robinhood-demo"], TX)).toBe(
      `https://explorer.testnet.chain.robinhood.com/tx/${TX}`,
    );
  });

  it("says how long ago in the largest unit", async () => {
    const { formatAgo } = await import("@/lib/format");
    expect(formatAgo(100, 105)).toBe("just now");
    expect(formatAgo(100, 145)).toBe("45 s ago");
    expect(formatAgo(0, 3_599)).toBe("59 m ago");
    expect(formatAgo(0, 7_200)).toBe("2 h ago");
    expect(formatAgo(0n, 86_400n * 40n)).toBe("40 d ago");
  });
});
