import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Earnings, EarningsFigures, MarketEarnings } from "@/lib/indexer";
import { marginTokenRead, marketRow, randomAddress } from "./fixtures";

const pepe = marketRow({ symbol: "PEPE" });
const wif = marketRow({ symbol: "WIF" });
const chain = { data: [pepe, wif] as unknown[] };

vi.mock("@/hooks/useMarkets", () => ({ useChainMarkets: () => chain }));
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
    render(wrap(<EarningsLive factory={randomAddress()} />));

    const totals = await screen.findByRole("region", { name: /all markets on/i });
    expect(totals.textContent).toContain("Creator earned (USDC)3.00");
    expect(totals.textContent).toContain("Vault earned (USDC)15.00");
    expect(totals.textContent).toContain("Claimed0.40");
    expect(totals.textContent).toContain("Unclaimed0.60");
    // All four parts of every fee: 15 + 2 + 2 + 3.
    expect(totals.textContent).toContain("All trading fees: 22.00 USDC.");
    expect(screen.getAllByText("Testnet figures")).toHaveLength(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://indexer.example.com/v1/earnings");

    // Largest creator earnings first, each linking to its market.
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
    render(wrap(<EarningsLive factory={randomAddress()} />));
    await screen.findByRole("table");

    const header = (name: RegExp) => screen.getByRole("button", { name });
    fireEvent.click(header(/^Vault earned/));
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
    render(wrap(<EarningsLive factory={randomAddress()} />));
    const totals = await screen.findByRole("region", { name: /all markets on/i });
    expect(totals.textContent).toContain("246,913,578,024,691,357,802,469.14");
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
    render(wrap(<EarningsLive factory={randomAddress()} />));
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
