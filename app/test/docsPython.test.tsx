import { render, screen, within } from "@testing-library/react";
import type { Abi } from "viem";
import { describe, expect, it } from "vitest";
import { DocsPython, PYTHON_EXAMPLES } from "@/components/docs/DocsPython";
import { DocsView } from "@/components/docs/DocsView";
import { marketFactoryAbi, perpMarketAbi, poolTwapAdapterAbi, testUsdcAbi } from "@/generated/abis";
import { NETWORKS } from "@/lib/network";
import { DEPLOYMENTS_REPO_URL, PUBLIC_PAGES, SDK_REPO_URL } from "@/lib/site";

/** The contract each example variable stands for, by the ABI the example loads for it. */
const CONTRACTS: Record<string, Abi> = {
  factory: marketFactoryAbi,
  market: perpMarketAbi,
  adapter: poolTwapAdapterAbi,
  token: testUsdcAbi,
};

/** Every `<variable>.functions.<name>(<args>)` call in the examples. */
function calls(): { contract: string; name: string; args: string }[] {
  const code = Object.values(PYTHON_EXAMPLES).join("\n");
  return [...code.matchAll(/\b(\w+)\.functions\.(\w+)\(([^()]*)\)/g)].map(([, c, n, a]) => ({
    contract: c!,
    name: n!,
    args: a!,
  }));
}

describe("the Python guide", () => {
  it("shows its sections in order, after one line on using any language", () => {
    render(<DocsPython />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Using Okean Perps from Python",
    );
    expect(
      screen.getByText(/Okean Perps is plain EVM contracts, so any language that can call them/),
    ).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Setup",
      "Connect",
      "Read markets",
      "Open and close a position",
      "Next steps",
    ]);
    const nav = screen.getByRole("navigation", { name: "Docs contents" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual([
      "#python-setup",
      "#python-connect",
      "#python-read",
      "#python-write",
      "#python-next",
    ]);
  });

  it("calls only functions the contracts have, with their number of arguments", () => {
    const found = calls();
    expect(found.length).toBeGreaterThan(20);
    for (const { contract, name, args } of found) {
      const abi = CONTRACTS[contract];
      expect(abi, `no ABI for ${contract}`).toBeDefined();
      const count = args.trim() === "" ? 0 : args.split(",").length;
      const fn = abi!.find(
        (item) => item.type === "function" && item.name === name && item.inputs.length === count,
      );
      expect(fn, `${contract}.${name} with ${count} arguments`).toBeDefined();
    }
  });

  it("takes the testnet RPCs from the site's own settings and the files from the deployments repo", () => {
    const { connect, setup, write } = PYTHON_EXAMPLES;
    expect(connect).toContain(`46630: "${NETWORKS["robinhood-demo"].DEFAULT_RPC_URL}"`);
    expect(connect).toContain(`99801: "${NETWORKS["elysium-testnet"].DEFAULT_RPC_URL}"`);
    expect(setup).toContain(`git clone ${DEPLOYMENTS_REPO_URL}`);
    // The write example's signed.raw_transaction needs web3.py 7 or later.
    expect(setup).toContain('pip install "web3>=7"');
    expect(connect).toContain('(network / "addresses.json")');
    expect(connect).toContain('(network / "abis" / f"{name}.json")');
    expect(write).toContain('{46630: "TestUSDG", 99801: "TestUSDC"}');
  });

  it("reads the key from the environment, runs on testnets only, and hard-codes no address", () => {
    const { write } = PYTHON_EXAMPLES;
    expect(write).toContain('os.environ["OKEAN_TESTNET_PRIVATE_KEY"]');
    expect(write).toContain('assert addresses["testnet"]');
    const { container } = render(<DocsPython />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/0x[0-9a-fA-F]{40}/);
    expect(Object.values(PYTHON_EXAMPLES).join("\n")).not.toMatch(/0x[0-9a-fA-F]{40}/);
    expect(text).not.toMatch(/audit|mainnet/i);
  });

  it("links the deployments repo and, as the next step, the TypeScript SDK", () => {
    render(<DocsPython />);
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain(DEPLOYMENTS_REPO_URL);
    expect(
      within(screen.getByRole("region", { name: "Next steps" }))
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toContain(SDK_REPO_URL);
  });

  it("is listed in the docs contents and the sitemap", () => {
    render(<DocsView network={NETWORKS["elysium-testnet"]} factory={null} deployments={{}} />);
    const nav = screen.getByRole("navigation", { name: "Docs contents" });
    expect(
      within(nav).getByRole("link", { name: "Using Okean Perps from Python" }).getAttribute("href"),
    ).toMatch(/^\/docs\/python\/?$/);
    expect(PUBLIC_PAGES).toContain("/docs/python/");
  });
});
