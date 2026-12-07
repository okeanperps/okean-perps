import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A mainnet build: Robinhood Chain and Elysium, made before either deployment unless a test says.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});
vi.mock("@/lib/contracts", async () => (await import("./fixtures")).noContractsModule());
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => {
    throw new Error("not found");
  },
}));

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import DocsPage from "@/app/docs/page";
import HomePage from "@/app/page";
import LaunchPage from "@/app/launch/page";
import PortfolioPage from "@/app/portfolio/page";
import TestTokensPage from "@/app/test-tokens/page";
import MarketsPage from "@/app/markets/page";
import VaultPage from "@/app/vault/page";
import { AppShell } from "@/components/AppShell";
import { NAV_LINKS } from "@/components/NavLinks";
import { Providers } from "@/components/Providers";
import { DocsView } from "@/components/docs/DocsView";
import { buildChains, chainFor } from "@/lib/chain";
import { parseDeployments } from "@/lib/deployments";
import { NETWORKS, NETWORK_KEYS, DEFAULT_NETWORK, riskNotice } from "@/lib/network";
import { resetMarginTokens } from "@/lib/marginToken";
import { NETWORK_STORAGE_KEY, selectedNetworkKey } from "@/lib/selectedNetwork";
import { marginTokenRead } from "./fixtures";

const address = () => privateKeyToAddress(generatePrivateKey());

// No margin token has been read until a test reads one.
beforeEach(() => {
  resetMarginTokens();
});

function show(page: React.ReactNode) {
  return render(
    <Providers>
      <AppShell>{page}</AppShell>
    </Providers>,
  );
}

function readFile(chainId: number): unknown {
  return JSON.parse(
    readFileSync(resolve(import.meta.dirname, `../../deployments/${chainId}.json`), "utf8"),
  );
}

/** The header's network switch. */
const networkSwitch = () => screen.getByRole("combobox", { name: "Network" }) as HTMLSelectElement;

function choose(key: string) {
  act(() => {
    fireEvent.change(networkSwitch(), { target: { value: key } });
  });
}

describe("mainnet build", () => {
  it("serves Robinhood Chain first, then Elysium, each defined here with its own gas coin", () => {
    expect(NETWORK_KEYS).toEqual(["robinhood", "elysium"]);
    expect(DEFAULT_NETWORK).toBe("robinhood");
    // The demo markets' two testnets come after, for wallets only: the switch never offers them.
    expect(buildChains.map((chain) => chain.id)).toEqual([4663, 99901, 46630, 99801]);

    const robinhood = chainFor("robinhood");
    expect(robinhood.name).toBe("Robinhood Chain");
    expect(robinhood.nativeCurrency).toEqual({ name: "Ether", symbol: "ETH", decimals: 18 });
    expect(robinhood.rpcUrls.default.http).toEqual(["https://rpc.mainnet.chain.robinhood.com"]);
    expect(robinhood.blockExplorers?.default.url).toBe("https://robinhoodchain.blockscout.com");
    expect(robinhood.testnet).toBe(false);

    const elysium = chainFor("elysium");
    expect(elysium.name).toBe("Elysium");
    expect(elysium.nativeCurrency.symbol).toBe("HYPE");
    expect(elysium.rpcUrls.default.http).toEqual(["https://rpc.elysium.kinetiq.xyz"]);
    expect(elysium.blockExplorers?.default.url).toBe("https://elysium.kinetiq.xyz/explorer");

    // Wallets get each demo network under its own testnet name.
    const robinhoodDemo = chainFor("robinhood-demo");
    expect(robinhoodDemo.name).toBe("Robinhood Chain Testnet");
    expect(robinhoodDemo.testnet).toBe(true);
    expect(robinhoodDemo.nativeCurrency.symbol).toBe("ETH");
    expect(robinhoodDemo.rpcUrls.default.http).toEqual(["https://rpc.testnet.chain.robinhood.com"]);
    expect(robinhoodDemo.blockExplorers?.default.url).toBe(
      "https://explorer.testnet.chain.robinhood.com",
    );
    const elysiumDemo = chainFor("elysium-demo");
    expect(elysiumDemo.name).toBe("Elysium Testnet");
    expect(elysiumDemo.nativeCurrency.symbol).toBe("HYPE");

    // The testnet build's own network is not part of a mainnet build.
    expect(() => chainFor("elysium-testnet")).toThrow(/does not serve/);
  });

  it("links addresses to each chain's own explorer", () => {
    expect(NETWORKS.robinhood.EXPLORER_ADDRESS_PREFIX).toBe(
      "https://robinhoodchain.blockscout.com/address/",
    );
    expect(NETWORKS.elysium.EXPLORER_ADDRESS_PREFIX).toBe("https://elysium.kinetiq.xyz/address/");
  });

  it("reads both real deployments files, each only for its own chain", () => {
    const robinhood = parseDeployments(readFile(4663), "robinhood");
    expect(robinhood.chainId).toBe(4663);
    expect(Object.keys(robinhood.contracts).sort()).toEqual(["MarketDeployer", "MarketFactory"]);
    expect(Object.keys(robinhood.external)).toEqual(["UniswapV3Factory"]);

    const elysium = parseDeployments(readFile(99901), "elysium");
    expect(elysium.chainId).toBe(99901);
    expect(Object.keys(elysium.contracts).sort()).toEqual(["MarketDeployer", "MarketFactory"]);
    expect(Object.keys(elysium.external)).toEqual(["UniswapV3Factory"]);

    // The two deployments share no address.
    const all = (d: typeof robinhood) => [
      ...Object.values(d.contracts),
      ...Object.values(d.external),
    ];
    expect(all(robinhood).filter((a) => all(elysium).includes(a))).toEqual([]);

    // A file is never read as the other chain's.
    expect(() => parseDeployments(readFile(4663), "elysium")).toThrow(/chainId/);
    expect(() => parseDeployments(readFile(99901), "robinhood")).toThrow(/chainId/);
  });

  it("refuses unknown and missing keys in a mainnet file", () => {
    const file = {
      chainId: 4663,
      deployBlock: 0,
      contracts: { MarketFactory: address(), MarketDeployer: address() },
      external: { UniswapV3Factory: address() },
    };
    expect(parseDeployments(file, "robinhood").contracts.TestUSDC).toBeUndefined();
    expect(() =>
      parseDeployments(
        { ...file, contracts: { ...file.contracts, Deployer: address() } },
        "robinhood",
      ),
    ).toThrow(/Deployer/);
    expect(() => parseDeployments({ ...file, keeper: address() }, "robinhood")).toThrow(/keeper/);
    expect(() =>
      parseDeployments({ ...file, contracts: { MarketFactory: address() } }, "robinhood"),
    ).toThrow(/MarketDeployer/);
    expect(() => parseDeployments({ ...file, external: {} }, "robinhood")).toThrow(
      /UniswapV3Factory/,
    );
  });

  it("has no test tokens page or nav link", () => {
    expect(NAV_LINKS.map((l) => l.label)).not.toContain("Test tokens");
    expect(() => TestTokensPage()).toThrow("not found");
  });

  it.each([
    ["home", () => <HomePage />],
    ["markets", () => <MarketsPage />],
    ["vaults", () => <VaultPage />],
    ["portfolio", () => <PortfolioPage />],
    ["launch", () => <LaunchPage />],
    ["docs", () => <DocsPage />],
  ])("shows no testnet copy on the %s page, and never mentions audits", async (_name, page) => {
    show(page());
    await screen.findByRole("button", { name: "Connect wallet" });
    // The docs' Demo markets section says plainly where the demo markets run; nothing else does.
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelector("#demo-markets")?.remove();
    const text = body.textContent ?? "";
    expect(text).not.toMatch(/testnet|test usdc|test token|faucet/i);
    expect(text).not.toMatch(/audit/i);
    expect(screen.queryByText("Testnet")).toBeNull();
    expect(screen.queryByRole("link", { name: /test tokens/i })).toBeNull();
    // The risk notice is in the footer on every page, and never claims losses beyond the margin.
    expect(screen.getByRole("contentinfo").textContent).toContain(riskNotice(null));
    expect(text).not.toMatch(/more than you deposit|beyond (your|the) deposit/i);
  });

  it.each([
    ["markets", () => <MarketsPage />],
    ["vaults", () => <VaultPage />],
  ])("puts the risk notice on the %s page itself", (_name, page) => {
    show(page());
    expect(screen.getByRole("note").textContent).toBe(
      "Smart contracts can contain bugs, and leveraged trading can lose all the margin you deposit. Use only what you can afford to lose.",
    );
  });

  it("names both chains in the headline and the footer", () => {
    show(<HomePage />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Perpetuals for every token, pool, meme and launch on Robinhood Chain and Elysium",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText("Built on Robinhood Chain and Elysium", { selector: "footer span" }),
    ).toBeTruthy();
  });

  it("names the selected chain's deployment while waiting for it", () => {
    show(<HomePage />);
    expect(
      screen.getByText("Markets open when the Robinhood Chain deployment goes live."),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Get test tokens" })).toBeNull();
  });
});

describe("network switch", () => {
  it("starts a first visit on Robinhood Chain and offers both chains", () => {
    show(<HomePage />);
    expect(networkSwitch().value).toBe("robinhood");
    expect(
      within(networkSwitch())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Robinhood Chain", "Elysium"]);
    expect(localStorage.getItem(NETWORK_STORAGE_KEY)).toBeNull();
  });

  it("switches every page part to the chosen chain", () => {
    show(<HomePage />);
    choose("elysium");
    expect(networkSwitch().value).toBe("elysium");
    expect(screen.getByText("Markets open when the Elysium deployment goes live.")).toBeTruthy();
    expect(screen.queryByText(/Robinhood Chain deployment/)).toBeNull();
  });

  it("remembers the choice for the next visit", () => {
    const first = show(<HomePage />);
    choose("elysium");
    expect(localStorage.getItem(NETWORK_STORAGE_KEY)).toBe("elysium");
    first.unmount();

    // The next visit opens on Elysium.
    show(<HomePage />);
    expect(selectedNetworkKey()).toBe("elysium");
    expect(networkSwitch().value).toBe("elysium");
    expect(screen.getByText("Markets open when the Elysium deployment goes live.")).toBeTruthy();
  });

  it("ignores a remembered network this build does not serve", () => {
    localStorage.setItem(NETWORK_STORAGE_KEY, "elysium-testnet");
    show(<HomePage />);
    expect(networkSwitch().value).toBe("robinhood");
  });

  it("follows a choice made in another tab", () => {
    show(<HomePage />);
    act(() => {
      localStorage.setItem(NETWORK_STORAGE_KEY, "elysium");
      window.dispatchEvent(new StorageEvent("storage", { key: NETWORK_STORAGE_KEY }));
    });
    expect(networkSwitch().value).toBe("elysium");
  });
});

describe("stablecoin naming", () => {
  it("names each chain's margin token as its factory does, and never one for another chain", () => {
    marginTokenRead("USDG", "robinhood");
    marginTokenRead("USDC", "elysium");
    show(<HomePage />);
    const subhead = () =>
      screen.getByText(/^Launch a market on a token’s/, { selector: "p" }).textContent;
    const footer = () => screen.getByRole("contentinfo").textContent;

    expect(subhead()).toBe(
      "Launch a market on a token’s USDG pool, or trade one long or short with USDG margin.",
    );
    expect(footer()).toContain(riskNotice("USDG"));
    expect(footer()).toContain("lose all the USDG margin you deposit");
    expect(document.body.textContent).not.toMatch(/\bUSDC\b/);

    choose("elysium");
    expect(subhead()).toBe(
      "Launch a market on a token’s USDC pool, or trade one long or short with USDC margin.",
    );
    expect(footer()).toContain("lose all the USDC margin you deposit");
    expect(document.body.textContent).not.toMatch(/\bUSDG\b/);
  });

  it("uses a plain word until the factory has been read", () => {
    show(<HomePage />);
    expect(screen.getByRole("list", { name: "At a glance" }).textContent).toContain(
      "Stablecoin margin",
    );
    expect(document.body.textContent).not.toMatch(/\bUSD[CG]\b/);
  });

  it("puts the token's name in the risk notice on the markets page", () => {
    marginTokenRead("USDG", "robinhood");
    show(<MarketsPage />);
    expect(screen.getByRole("note").textContent).toBe(
      "Smart contracts can contain bugs, and leveraged trading can lose all the USDG margin you deposit. Use only what you can afford to lose.",
    );
  });

  it("gives the docs one table per chain, each with its own network, token and contracts", () => {
    const robinhood = parseDeployments(readFile(4663), "robinhood");
    const elysium = parseDeployments(readFile(99901), "elysium");
    const usdg = marginTokenRead("USDG", "robinhood");
    const usdc = marginTokenRead("USDC", "elysium");
    render(
      <Providers>
        <DocsView
          network={NETWORKS.robinhood}
          factory={null}
          deployments={{ robinhood, elysium }}
        />
      </Providers>,
    );
    const section = document.getElementById("contracts")!;
    const table = (name: string) => within(section).getByRole("table", { name });
    const row = (t: HTMLElement, label: string) =>
      within(t).getByRole("rowheader", { name: label }).closest("tr")!;

    const rh = table("Robinhood Chain");
    expect(row(rh, "Chain ID").textContent).toContain("4663");
    expect(row(rh, "RPC").textContent).toContain("https://rpc.mainnet.chain.robinhood.com");
    expect(row(rh, "Gas token").textContent).toContain("ETH");
    expect(row(rh, "Margin token").textContent).toContain(`USDG, 6 decimals: ${usdg.address}`);
    expect(within(row(rh, "Margin token")).getByRole("link").getAttribute("href")).toBe(
      `https://robinhoodchain.blockscout.com/address/${usdg.address}`,
    );
    const rhFactory = within(rh).getByRole("link", {
      name: new RegExp(robinhood.contracts.MarketFactory),
    });
    expect(rhFactory.getAttribute("href")).toBe(
      `https://robinhoodchain.blockscout.com/address/${robinhood.contracts.MarketFactory}`,
    );

    const el = table("Elysium");
    expect(row(el, "Chain ID").textContent).toContain("99901");
    expect(row(el, "Gas token").textContent).toContain("HYPE");
    expect(row(el, "Margin token").textContent).toContain(`USDC, 6 decimals: ${usdc.address}`);
    const elFactory = within(el).getByRole("link", {
      name: new RegExp(elysium.contracts.MarketFactory),
    });
    expect(elFactory.getAttribute("href")).toBe(
      `https://elysium.kinetiq.xyz/address/${elysium.contracts.MarketFactory}`,
    );
    // Each chain's addresses appear in its own table only.
    expect(within(el).queryByText(robinhood.contracts.MarketFactory)).toBeNull();
    expect(within(rh).queryByText(elysium.contracts.MarketFactory)).toBeNull();
  });
});

describe("wallet sign-in through Privy on mainnet", () => {
  it("offers Robinhood Chain and Elysium, then the demo testnets, starting on the selected one", async () => {
    const { privyConfig } = await import("@/lib/privyConfig");
    const robinhood = privyConfig("robinhood", "dark");
    expect(robinhood.supportedChains!.map((c) => c.id)).toEqual([4663, 99901, 46630, 99801]);
    expect(robinhood.defaultChain!.id).toBe(4663);
    expect(robinhood.defaultChain!.nativeCurrency.symbol).toBe("ETH");
    expect(privyConfig("elysium", "dark").defaultChain!.id).toBe(99901);
  });
});
