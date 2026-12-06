import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// A build made before the testnet deployment: no deployments file, so no addresses.
vi.mock("@/lib/contracts", async () => (await import("./fixtures")).noContractsModule());
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));

import HomePage from "@/app/page";
import LaunchPage from "@/app/launch/page";
import PortfolioPage from "@/app/portfolio/page";
import TestTokensPage from "@/app/test-tokens/page";
import MarketsPage from "@/app/markets/page";
import VaultPage from "@/app/vault/page";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";

let errors: MockInstance;
let warnings: MockInstance;

beforeEach(() => {
  errors = vi.spyOn(console, "error");
  warnings = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(errors).not.toHaveBeenCalled();
  expect(warnings).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

function show(page: React.ReactNode) {
  return render(
    <Providers>
      <AppShell>{page}</AppShell>
    </Providers>,
  );
}

const PAGES: ReadonlyArray<[string, () => React.ReactNode, string, RegExp]> = [
  [
    "home",
    () => <HomePage />,
    "Perpetuals for every token, pool, meme and launch on Elysium",
    /Markets open when the testnet deployment goes live/,
  ],
  [
    "markets",
    () => <MarketsPage />,
    "Markets",
    /Orders open when the testnet deployment goes live/,
  ],
  ["vaults", () => <VaultPage />, "Vaults", /Vaults open when the testnet deployment goes live/],
  ["portfolio", () => <PortfolioPage />, "Portfolio", /once the testnet deployment goes live/],
  [
    "launch",
    () => <LaunchPage />,
    "Launch a market",
    /Launching opens when the testnet deployment goes live/,
  ],
  [
    "test tokens",
    () => <TestTokensPage />,
    "Test tokens",
    /faucet opens when the testnet deployment goes live/,
  ],
];

describe("preview build, before the testnet deployment", () => {
  it.each(PAGES)(
    "renders the %s page with honest empty states",
    async (_name, page, title, empty) => {
      show(page());
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
      expect(screen.getByText(empty)).toBeTruthy();
      // Navigation and the wallet button work without a deployment.
      expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Connect wallet" })).toBeTruthy();
      // No figures are made up: nothing that reads our contracts is on the page.
      expect(document.body.textContent).not.toMatch(/\d USDC/);
    },
  );

  it("sends visitors to the test tokens page from the empty markets list", () => {
    show(<HomePage />);
    expect(screen.getByRole("link", { name: "Get test tokens" }).getAttribute("href")).toMatch(
      /^\/test-tokens\/?$/,
    );
  });

  it("explains the tiers without numbers until the factory can be read", () => {
    show(<LaunchPage />);
    expect(screen.getByRole("heading", { name: "Tiers" })).toBeTruthy();
    expect(
      screen.getByText(/two tiers, Guarded and Standard; HyperCore pricing is coming/),
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("still points to the HYPE faucet for gas", () => {
    show(<TestTokensPage />);
    expect(screen.getByRole("link", { name: "Elysium testnet faucet" }).getAttribute("href")).toBe(
      "https://elysium.kinetiq.xyz/testnet-faucet",
    );
  });
});

describe("testnet build stays as it was", () => {
  it("keeps the Testnet pill, the testnet footer and the test tokens link, with no risk notice", () => {
    show(<MarketsPage />);
    expect(screen.getAllByText("Testnet").length).toBeGreaterThan(0);
    expect(screen.getByText("Elysium testnet only. Test USDC has no value.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Test tokens" })).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
  });
});
