import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { marginSymbols } from "../scripts/margin-symbols.mjs";
import type { Earnings, EarningsFigures, MarketEarnings } from "@/lib/indexer";
import { marginTokenRead, marketRow, randomAddress } from "./fixtures";

const pepe = marketRow({ symbol: "PEPE" });
const wif = marketRow({ symbol: "WIF" });
const rdemo = marketRow({ symbol: "RDEMO1" });
const edemo = marketRow({ symbol: "EDEMO1" });

// Each network's factory, and the markets the chain lists for it: names come from there.
const FACTORY: Record<string, `0x${string}`> = {
  "elysium-testnet": randomAddress(),
  "robinhood-demo": randomAddress(),
  "elysium-demo": randomAddress(),
  robinhood: randomAddress(),
};
const ROWS = new Map<string, unknown[]>([
  [FACTORY["elysium-testnet"]!, [pepe, wif]],
  [FACTORY["robinhood"]!, [pepe, wif]],
  [FACTORY["robinhood-demo"]!, [rdemo]],
  [FACTORY["elysium-demo"]!, [edemo]],
]);
vi.mock("@/lib/contracts", async (original) => ({
  ...(await original<object>()),
  factoryFor: (key: string) => FACTORY[key] ?? null,
}));
vi.mock("@/lib/markets", async (original) => ({
  ...(await original<object>()),
  readMarkets: async (_client: unknown, factory: string) => ROWS.get(factory) ?? [],
}));
// The page names each market by its token's symbol, read from the token on its own chain.
const SYMBOLS = new Map(
  [pepe, wif, rdemo, edemo].map((m) => [m.token.toLowerCase(), m.symbol as string]),
);
const symbolReads: string[] = [];
vi.mock("@/lib/client", () => ({
  clientFor: (network: string) => ({
    readContract: async ({ address }: { address: string }) => {
      symbolReads.push(network);
      const symbol = SYMBOLS.get(address.toLowerCase());
      if (!symbol) throw new Error("no symbol");
      return symbol;
    },
  }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/earnings/" }));

/** How far the indexer has read, on every answer. */
const META = { indexedBlock: 40, indexedTime: 1_800_000_000 };

function figures(overrides: Partial<EarningsFigures> = {}): EarningsFigures {
  return {
    toVault: "5000000",
    toInsurance: "2000000",
    toTreasury: "2000000",
    toCreator: "1000000",
    creatorClaimed: "400000",
    creatorUnclaimed: "600000",
    last24h: {
      toVault: "500000",
      toInsurance: "200000",
      toTreasury: "200000",
      toCreator: "100000",
    },
    ...overrides,
  };
}

function market(
  row: { address: `0x${string}`; token: `0x${string}`; creator: `0x${string}` },
  overrides: Partial<EarningsFigures> = {},
): MarketEarnings {
  return { market: row.address, token: row.token, creator: row.creator, ...figures(overrides) };
}

/** Loads the earnings parts against an indexer at `url` ("" for none) answering `body`. */
async function load(url: string, body: unknown) {
  vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", url);
  vi.resetModules();
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(body)));
  vi.stubGlobal("fetch", fetchMock);
  (await import("./fixtures")).marginTokenRead("USDC");
  return {
    ...(await import("@/components/EarningsView")),
    ...(await import("@/components/EarningsSlot")),
    ...(await import("@/components/EarningsCard")),
    ...(await import("@/components/EarningsTable")),
    fetchMock,
  };
}

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** The table's market names, top to bottom. */
function order() {
  const table = screen.getByRole("table");
  return within(table)
    .getAllByRole("rowheader")
    .map((cell) => cell.textContent);
}

beforeEach(() => marginTokenRead("USDC"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("creator earnings page", () => {
  it("shows totals across markets and each market, labelled as testnet", async () => {
    const body: Earnings = {
      ...META,
      totals: figures({ toCreator: "3000000", toVault: "15000000" }),
      markets: [market(pepe), market(wif, { toCreator: "2000000", toVault: "10000000" })],
    };
    const { EarningsLive, fetchMock } = await load("http://indexer.example.com", body);
    render(wrap(<EarningsLive main="elysium-testnet" demos={[]} />));

    const totals = await screen.findByRole("region", { name: /all markets on/i });
    expect(totals.textContent).toContain("Creator earned (USDC)3.00");
    expect(totals.textContent).toContain("Vault earned (USDC)15.00");
    expect(totals.textContent).toContain("Claimed0.40");
    expect(totals.textContent).toContain("Unclaimed0.60");
    // All four parts of every fee: 15 + 2 + 2 + 3.
    expect(totals.textContent).toContain("All trading fees: 22.00 USDC.");
    expect(screen.getAllByText("Testnet figures")).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://indexer.example.com/v1/earnings");

    // Largest creator earnings first, each linking to its market.
    // Names follow once the tokens' symbols are read.
    await screen.findByRole("link", { name: "PEPE" });
    expect(order()).toEqual(["WIF", "PEPE"]);
    const link = screen.getByRole("link", { name: "PEPE" });
    expect(link.getAttribute("href")).toMatch(new RegExp(`/markets/?\\?market=${pepe.address}$`));
  });

  it("sorts by any amount column, both ways", async () => {
    const body: Earnings = {
      ...META,
      totals: figures(),
      markets: [
        market(pepe, { creatorUnclaimed: "900000", toVault: "1000000" }),
        market(wif, { creatorUnclaimed: "100000", toVault: "9000000" }),
      ],
    };
    const { EarningsLive } = await load("http://indexer.example.com", body);
    render(wrap(<EarningsLive main="elysium-testnet" demos={[]} />));
    await screen.findByRole("table");

    const header = (name: RegExp) => screen.getByRole("button", { name });
    fireEvent.click(header(/^Vault earned/));
    // Names follow once the tokens' symbols are read.
    await screen.findByRole("link", { name: "PEPE" });
    expect(order()).toEqual(["WIF", "PEPE"]);
    expect(
      header(/^Vault earned/)
        .closest("th")
        ?.getAttribute("aria-sort"),
    ).toBe("descending");
    fireEvent.click(header(/^Vault earned/));
    expect(order()).toEqual(["PEPE", "WIF"]);
    expect(
      header(/^Vault earned/)
        .closest("th")
        ?.getAttribute("aria-sort"),
    ).toBe("ascending");
    fireEvent.click(header(/^Unclaimed/));
    expect(order()).toEqual(["PEPE", "WIF"]);
    expect(
      header(/^Vault earned/)
        .closest("th")
        ?.getAttribute("aria-sort"),
    ).toBe("none");
  });

  it("shows and sorts amounts past what a float can hold", async () => {
    // Differ only in the last unit, far beyond 2^53.
    const small = "123456789012345678901234567890";
    const large = "123456789012345678901234567891";
    const body: Earnings = {
      ...META,
      totals: figures({ toCreator: "246913578024691357802469135781" }),
      markets: [market(pepe, { toCreator: small }), market(wif, { toCreator: large })],
    };
    const { EarningsLive, sortEarnings } = await load("http://indexer.example.com", body);
    render(wrap(<EarningsLive main="elysium-testnet" demos={[]} />));
    const totals = await screen.findByRole("region", { name: /all markets on/i });
    expect(totals.textContent).toContain("246,913,578,024,691,357,802,469.14");
    // Names follow once the tokens' symbols are read.
    await screen.findByRole("link", { name: "PEPE" });
    expect(order()).toEqual(["WIF", "PEPE"]);
    expect(screen.getByRole("table").textContent).toContain("123,456,789,012,345,678,901,234.57");
    expect(sortEarnings(body.markets, "toCreator", false).map((m) => m.market)).toEqual([
      pepe.address,
      wif.address,
    ]);
  });

  it("says so when no market has taken a fee yet", async () => {
    const { EarningsLive } = await load("http://indexer.example.com", {
      ...META,
      totals: figures({
        toVault: "0",
        toInsurance: "0",
        toTreasury: "0",
        toCreator: "0",
        creatorClaimed: "0",
        creatorUnclaimed: "0",
      }),
      markets: [],
    });
    render(wrap(<EarningsLive main="elysium-testnet" demos={[]} />));
    expect(await screen.findByText("No market has taken a trading fee yet.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("without an indexer says earnings are not available yet, and asks for nothing", async () => {
    const { EarningsSlot, fetchMock } = await load("", {});
    render(wrap(<EarningsSlot factory={randomAddress()} />));
    expect(screen.getByText("Earnings are not available yet.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("before the deployment says where earnings will show", async () => {
    const { EarningsSlot } = await load("http://indexer.example.com", {});
    render(wrap(<EarningsSlot factory={null} />));
    expect(screen.getByText(/Earnings show here once markets open on/)).toBeTruthy();
  });

  it("leads with the creator's and the vault's share, as the contracts split fees", async () => {
    vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", "");
    vi.resetModules();
    const { DOCS_TERMS, percent } = await import("@/lib/docsTerms");
    const { default: EarningsPage, metadata } = await import("@/app/earnings/page");
    render(wrap(<EarningsPage />));
    const split = DOCS_TERMS.feeSplitBps;
    expect(percent(split.creator)).toBe("10%");
    expect(percent(split.vault)).toBe("50%");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Creator earnings");
    const lede = screen.getByText(/Launching a market earns its creator/);
    expect(lede.textContent).toBe(
      "Launching a market earns its creator 10% of that market’s trading fees, while liquidity providers earn 50% through the market’s vault.",
    );
    expect(document.body.textContent).not.toMatch(/audit/i);
    expect(metadata.alternates).toEqual({ canonical: "/earnings/" });
  });
});

describe("a market's earnings card", () => {
  it("shows the market's creator and vault earnings", async () => {
    const one = market(pepe, { toCreator: "1234567", creatorUnclaimed: "1000000" });
    const { MarketEarningsCard, fetchMock } = await load("http://indexer.example.com", {
      earnings: one,
      ...META,
    });
    render(wrap(<MarketEarningsCard market={pepe.address} />));
    const card = await screen.findByRole("region", { name: /earnings/i });
    await within(card).findByText("1.23");
    expect(card.textContent).toContain("Creator earned (USDC)1.23");
    expect(card.textContent).toContain("Unclaimed1.00");
    expect(card.textContent).toContain("Vault earned (USDC)5.00");
    expect(card.textContent).toContain("Creator, last 24 h0.10");
    expect(card.textContent).toContain("Testnet figures");
    expect(card.textContent).toContain("The creator earns 10%");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `http://indexer.example.com/v1/markets/${pepe.address.toLowerCase()}/earnings`,
    );
  });

  it("without an indexer says earnings are not available yet", async () => {
    const { MarketEarningsCard } = await load("", {});
    render(wrap(<MarketEarningsCard market={pepe.address} />));
    expect(screen.getByText("Earnings are not available yet.")).toBeTruthy();
  });
});

describe("the earnings page on the site", () => {
  it("is in the main nav and the public pages", async () => {
    vi.resetModules();
    const { NAV_LINKS } = await import("@/components/NavLinks");
    const { PUBLIC_PAGES } = await import("@/lib/site");
    expect(NAV_LINKS).toContainEqual({ href: "/earnings/", label: "Earnings" });
    expect(PUBLIC_PAGES).toContain("/earnings/");
  });
});

describe("creator earnings on mainnet, before its own indexer", () => {
  const RH = "http://robinhood-demo.example.com";
  const EL = "http://elysium-demo.example.com";
  const MAIN = "http://robinhood.example.com";
  const DEMOS = ["robinhood-demo", "elysium-demo"] as const;

  /** A mainnet build with the given indexers ("" for none); each answers through `answers`. */
  async function loadMainnet(
    urls: { main?: string; robinhoodDemo?: string; elysiumDemo?: string },
    answers: Record<string, () => Response>,
    { liveMargin = true }: { liveMargin?: boolean } = {},
  ) {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_INDEXER_URL", "");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_INDEXER_URL", urls.main ?? "");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_DEMO_INDEXER_URL", urls.robinhoodDemo ?? "");
    vi.stubEnv("NEXT_PUBLIC_ELYSIUM_DEMO_INDEXER_URL", urls.elysiumDemo ?? "");
    vi.resetModules();
    const fetchMock = vi.fn(async (url: string) => {
      const host = Object.keys(answers).find((base) => url.startsWith(base));
      return host ? answers[host]!() : new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { marginTokenRead: read } = await import("./fixtures");
    (await import("@/lib/marginToken")).resetMarginTokens();
    if (liveMargin) {
      read("tUSDG", "robinhood-demo");
      read("tUSDC", "elysium-demo");
      read("USDG", "robinhood");
    }
    return {
      ...(await import("@/components/EarningsSlot")),
      ...(await import("@/components/EarningsView")),
      fetchMock,
    };
  }

  const json = (body: unknown) => () => new Response(JSON.stringify(body));
  const down = () => new Response("{}", { status: 503 });
  const rhBody: Earnings = {
    ...META,
    totals: figures({ toCreator: "7000000" }),
    markets: [market(rdemo, { toCreator: "7000000" })],
  };
  const elBody: Earnings = {
    ...META,
    totals: figures({ toCreator: "3000000" }),
    markets: [market(edemo, { toCreator: "3000000" })],
  };

  beforeEach(() => {
    symbolReads.length = 0;
  });

  it("lists each demo network's markets on its own, labelled demo figures in its test token", async () => {
    const { EarningsSlot, demoFiguresLabel, fetchMock } = await loadMainnet(
      { robinhoodDemo: RH, elysiumDemo: EL },
      { [RH]: json(rhBody), [EL]: json(elBody) },
    );
    render(wrap(<EarningsSlot factory={FACTORY.robinhood!} demoNetworks={DEMOS} />));

    const rh = await screen.findByRole("region", { name: "Robinhood Chain demo" });
    const el = await screen.findByRole("region", { name: "Elysium demo" });
    expect(screen.getByRole("heading", { level: 2, name: "Demo markets" })).toBeTruthy();
    expect(demoFiguresLabel("tUSDG")).toBe("Demo figures · tUSDG");
    expect(within(rh).getByText("Demo figures · tUSDG")).toBeTruthy();
    expect(within(el).getByText("Demo figures · tUSDC")).toBeTruthy();
    expect(within(rh).getByRole("link", { name: "RDEMO1" }).getAttribute("href")).toContain(
      "chain=46630",
    );
    expect(within(el).getByRole("link", { name: "EDEMO1" }).getAttribute("href")).toContain(
      "chain=99801",
    );

    // Each network's totals are its own: 7.00 and 3.00, never a combined 10.00.
    expect(rh.textContent).toContain("Creator earned (tUSDG)7.00");
    expect(el.textContent).toContain("Creator earned (tUSDC)3.00");
    expect(document.body.textContent).not.toContain("10.00");
    // Mainnet has no indexer: no mainnet section, and no "not available" line.
    expect(screen.queryByRole("region", { name: /All markets on Robinhood Chain/ })).toBeNull();
    expect(screen.queryByText("Earnings are not available yet.")).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      `${EL}/v1/earnings`,
      `${RH}/v1/earnings`,
    ]);
    // Names come from the listed tokens' symbols on each demo chain, nothing more.
    expect([...new Set(symbolReads)].sort()).toEqual(["elysium-demo", "robinhood-demo"]);
  });

  it("shows each demo network's own test token from the build, before any live read", async () => {
    // What the build gives the page for a mainnet build: the deployments files' test tokens.
    const deployments = Object.fromEntries(
      ["4663", "99901", "46630", "99801"].map((id) => [
        id,
        JSON.parse(
          readFileSync(resolve(import.meta.dirname, `../../deployments/${id}.json`), "utf8"),
        ),
      ]),
    );
    vi.stubEnv("OKEAN_MARGIN_SYMBOLS", JSON.stringify(marginSymbols(deployments, {})));
    const { EarningsLive } = await loadMainnet(
      { robinhoodDemo: RH, elysiumDemo: EL },
      { [RH]: json(rhBody), [EL]: json(elBody) },
      { liveMargin: false },
    );
    render(wrap(<EarningsLive main={null} demos={DEMOS} />));
    const rh = await screen.findByRole("region", { name: "Robinhood Chain demo" });
    const el = await screen.findByRole("region", { name: "Elysium demo" });
    for (const [block, unit] of [
      [rh, "tUSDG"],
      [el, "tUSDC"],
    ] as const) {
      expect(within(block).getByText(`Demo figures · ${unit}`)).toBeTruthy();
      expect(within(block).getByText(`Creator earned (${unit})`)).toBeTruthy();
      expect(within(block).getByText(`Vault earned (${unit})`)).toBeTruthy();
      expect(block.textContent).toMatch(new RegExp(`All trading fees: [\\d,.]+ ${unit}\\.`));
      expect(within(block).getByRole("table").textContent).toContain(`amounts in ${unit}`);
    }
    expect(document.body.textContent).not.toMatch(/stablecoin/i);
  });

  it("shows the demo network that answers, and a line for the one that does not", async () => {
    const { EarningsLive } = await loadMainnet(
      { robinhoodDemo: RH, elysiumDemo: EL },
      { [RH]: down, [EL]: json(elBody) },
    );
    render(wrap(<EarningsLive main={null} demos={DEMOS} />));
    expect(await screen.findByRole("region", { name: "Elysium demo" })).toBeTruthy();
    expect(
      await screen.findByText(
        /Earnings on Robinhood Chain demo are unavailable right now/,
        undefined,
        {
          timeout: 4_000,
        },
      ),
    ).toBeTruthy();
  });

  it("with both demo indexers down, says earnings are not available yet", async () => {
    const { EarningsLive } = await loadMainnet(
      { robinhoodDemo: RH, elysiumDemo: EL },
      { [RH]: down, [EL]: down },
    );
    render(wrap(<EarningsLive main={null} demos={DEMOS} />));
    expect(
      await screen.findByText("Earnings are not available yet.", undefined, { timeout: 4_000 }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Demo markets" })).toBeNull();
  });

  it("with no indexer anywhere, says earnings are not available yet and asks no one", async () => {
    const { EarningsSlot, fetchMock } = await loadMainnet({}, {});
    render(wrap(<EarningsSlot factory={FACTORY.robinhood!} demoNetworks={DEMOS} />));
    expect(screen.getByText("Earnings are not available yet.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("once mainnet has its own indexer, shows it first and unlabelled, the demo markets below", async () => {
    const mainBody: Earnings = { ...META, totals: figures(), markets: [market(pepe)] };
    const { EarningsLive } = await loadMainnet(
      { main: MAIN, robinhoodDemo: RH, elysiumDemo: EL },
      { [MAIN]: json(mainBody), [RH]: json(rhBody), [EL]: json(elBody) },
    );
    render(wrap(<EarningsLive main="robinhood" demos={DEMOS} />));
    const main = await screen.findByRole("region", { name: "All markets on Robinhood Chain" });
    const demoSection = await screen.findByRole("region", { name: "Demo markets" });
    expect(main.textContent).toContain("Creator earned (USDG)1.00");
    expect(main.textContent).not.toMatch(/figures/);
    expect(
      main.compareDocumentPosition(demoSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(await within(demoSection).findByText("Demo figures · tUSDG")).toBeTruthy();
  });
});
