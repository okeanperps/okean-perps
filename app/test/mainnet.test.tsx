import { render, screen } from "@testing-library/react";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

// A mainnet build, made before the mainnet deployment.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.settingsFor("mainnet") };
});
vi.mock("@/lib/contracts", () => ({ deployments: null, factoryAddress: null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => {
    throw new Error("not found");
  },
}));

import HomePage from "@/app/page";
import LaunchPage from "@/app/launch/page";
import PortfolioPage from "@/app/portfolio/page";
import TestTokensPage from "@/app/test-tokens/page";
import TradePage from "@/app/trade/page";
import VaultPage from "@/app/vault/page";
import { AppShell } from "@/components/AppShell";
import { NAV_LINKS } from "@/components/NavLinks";
import { Providers } from "@/components/Providers";
import { elysium } from "@/lib/chain";
import { parseDeployments } from "@/lib/deployments";
import { RISK_NOTICE } from "@/lib/network";

const address = () => privateKeyToAddress(generatePrivateKey());

function show(page: React.ReactNode) {
  return render(
    <Providers>
      <AppShell>{page}</AppShell>
    </Providers>,
  );
}

describe("mainnet build", () => {
  it("is chain 99901 named Elysium, on the mainnet RPC unless the build names another", () => {
    expect(elysium.id).toBe(99901);
    expect(elysium.name).toBe("Elysium");
    expect(elysium.testnet).toBe(false);
    expect(elysium.rpcUrls.default.http).toEqual(["https://rpc.elysium.kinetiq.xyz"]);
  });

  it("reads the mainnet deployments file, which has no testnet-only keys", () => {
    // The layout of 99901.json in deployments/README.md, with addresses in place of "0x...".
    const file = {
      chainId: 99901,
      deployBlock: 0,
      contracts: {
        MarketFactory: address(),
        MarketDeployer: address(),
      },
      external: {
        UniswapV3Factory: address(),
      },
    };
    const parsed = parseDeployments(file);
    expect(parsed.chainId).toBe(99901);
    expect(parsed.contracts.TestUSDC).toBeUndefined();
    expect(parsed.contracts.TestTokenLauncher).toBeUndefined();
    expect(parsed.external.UniswapV3SwapRouter).toBeUndefined();
    expect(parsed.external.WrappedHYPE).toBeUndefined();
    expect(() => parseDeployments({ ...file, chainId: 99801 })).toThrow(/chainId/);
  });

  it("still refuses unknown and missing keys in the mainnet file", () => {
    const file = {
      chainId: 99901,
      deployBlock: 0,
      contracts: { MarketFactory: address(), MarketDeployer: address() },
      external: { UniswapV3Factory: address() },
    };
    expect(() =>
      parseDeployments({ ...file, contracts: { ...file.contracts, Deployer: address() } }),
    ).toThrow(/Deployer/);
    expect(() => parseDeployments({ ...file, keeper: address() })).toThrow(/keeper/);
    expect(() => parseDeployments({ ...file, contracts: { MarketFactory: address() } })).toThrow(
      /MarketDeployer/,
    );
    expect(() => parseDeployments({ ...file, external: {} })).toThrow(/UniswapV3Factory/);
  });

  it("has no test tokens page or nav link", () => {
    expect(NAV_LINKS.map((l) => l.label)).not.toContain("Test tokens");
    expect(() => TestTokensPage()).toThrow("not found");
  });

  it.each([
    ["home", () => <HomePage />],
    ["trade", () => <TradePage />],
    ["vaults", () => <VaultPage />],
    ["portfolio", () => <PortfolioPage />],
    ["launch", () => <LaunchPage />],
  ])("shows no testnet copy on the %s page, and never mentions audits", async (_name, page) => {
    show(page());
    await screen.findByRole("button", { name: "Connect wallet" });
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/testnet|test usdc|test token|faucet/i);
    expect(text).not.toMatch(/audit/i);
    expect(screen.queryByText("Testnet")).toBeNull();
    expect(screen.queryByRole("link", { name: /test tokens/i })).toBeNull();
    // The risk notice is in the footer on every page.
    expect(screen.getByRole("contentinfo").textContent).toContain(RISK_NOTICE);
  });

  it.each([
    ["trade", () => <TradePage />],
    ["vaults", () => <VaultPage />],
  ])("puts the risk notice on the %s page itself", (_name, page) => {
    show(page());
    expect(screen.getByRole("note").textContent).toBe(
      "Smart contracts can contain bugs, and trading perpetuals can lose more than you deposit. Use only what you can afford to lose.",
    );
  });

  it("names the chain without testnet wording while waiting for the deployment", () => {
    show(<HomePage />);
    expect(screen.getByText("Markets open when the deployment goes live.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Get test tokens" })).toBeNull();
  });
});
