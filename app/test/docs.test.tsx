import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Every chain read goes through this mock: it answers tierParams only, and fails on anything else.
const { readContract } = vi.hoisted(() => ({ readContract: vi.fn() }));
vi.mock("@/lib/client", () => ({ clientFor: () => ({ readContract }) }));

import { DocsView } from "@/components/docs/DocsView";
import { Providers } from "@/components/Providers";
import { NETWORKS } from "@/lib/network";
import type { TierParams } from "@/lib/trade";
import { contractsModule, marginTokenRead } from "./fixtures";

const TESTNET = NETWORKS["elysium-testnet"];

/** Tier numbers no tier really has, so any that show must have come from this read. */
const CHAIN_TIERS: TierParams[] = [
  {
    maxLeverage: 7n,
    maintenanceMarginBps: 1_234n,
    skewCapRatioBps: 4_321n,
    maxFundingBpsPerHour: 17n,
    maxSkewFeeBps: 61n,
    minCreatorStake: 3_456_000_000n,
    liquidationTargetBps: 2_222n,
    minPoolAge: 3n * 86_400n,
    minMoveCost: 12_345_000_000n,
    openInterestShareBps: 3_333n,
    moveCapBps: 150n,
  },
  {
    maxLeverage: 9n,
    maintenanceMarginBps: 876n,
    skewCapRatioBps: 9_100n,
    maxFundingBpsPerHour: 13n,
    maxSkewFeeBps: 44n,
    minCreatorStake: 6_789_000_000n,
    liquidationTargetBps: 1_111n,
    minPoolAge: 9n * 86_400n,
    minMoveCost: 67_890_000_000n,
    openInterestShareBps: 6_666n,
    moveCapBps: 250n,
  },
];

const SECTION_TITLES = [
  "What Okean Perps is",
  "Getting started",
  "How a market is priced",
  "Trading",
  "Liquidations",
  "Where losses go",
  "Vaults",
  "Launching a market",
  "The two tiers",
  "Wind-down",
  "Networks and contracts",
  "Runes launches",
  "Quantum accounts",
  "Risks",
];

beforeEach(() => {
  marginTokenRead("USDC");
  readContract.mockReset();
  readContract.mockImplementation(
    async ({ functionName, args }: { functionName: string; args: [number] }) => {
      if (functionName !== "tierParams") throw new Error(`unexpected call ${functionName}`);
      return CHAIN_TIERS[args[0]];
    },
  );
});

function showDocs(live = true) {
  const { deployments, factoryAddress } = contractsModule();
  render(
    <Providers>
      <DocsView
        network={TESTNET}
        factory={live ? factoryAddress : null}
        deployments={live ? { "elysium-testnet": deployments as never } : {}}
      />
    </Providers>,
  );
  return { deployments, factoryAddress };
}

describe("docs page", () => {
  it("renders every section, each listed in the contents", () => {
    showDocs();
    expect(screen.getByRole("heading", { level: 1, name: "Docs" })).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(SECTION_TITLES);

    const contents = screen.getByRole("navigation", { name: "Docs contents" });
    const all = within(contents).getAllByRole("link");
    // This page's sections, then the guides on their own pages.
    expect(all.map((l) => l.textContent)).toEqual([
      ...SECTION_TITLES,
      "Using Okean Perps from Python",
    ]);
    const links = all.slice(0, SECTION_TITLES.length);
    for (const link of links) {
      const id = link.getAttribute("href")!.slice(1);
      expect(document.getElementById(id)?.tagName).toBe("SECTION");
    }
  });

  it("folds the contents behind a button, and folds them again after a jump", () => {
    showDocs();
    const toggle = screen.getByRole("button", { name: "Contents" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Docs contents" })).getByText("Vaults"),
    );
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("reads every tier number from the factory's tierParams", async () => {
    const { factoryAddress } = showDocs();
    const table = await screen.findByRole(
      "table",
      { name: /read from the market factory/ },
      // The live table loads after the page, as it does in the browser.
      { timeout: 10_000 },
    );
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: factoryAddress, functionName: "tierParams", args: [0] }),
    );
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: factoryAddress, functionName: "tierParams", args: [1] }),
    );
    const row = (label: string) =>
      within(within(table).getByRole("rowheader", { name: label }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(row("Largest leverage")).toEqual(["7x", "9x"]);
    expect(row("Maintenance margin")).toEqual(["12.34%", "8.76%"]);
    expect(row("Liquidation target")).toEqual(["22.22%", "11.11%"]);
    expect(row("Skew cap, share of the vault")).toEqual(["43.21%", "91%"]);
    expect(row("Funding at the skew cap, per hour")).toEqual(["0.17%", "0.13%"]);
    expect(row("Skew fee at the skew cap")).toEqual(["0.61%", "0.44%"]);
    expect(row("Largest price step per update")).toEqual(["1.5%", "2.5%"]);
    expect(row("Creator stake, at least")).toEqual(["3,456 USDC", "6,789 USDC"]);
    expect(row("Pool watched before launch")).toEqual(["3 d", "9 d"]);
    expect(row("Cost to move the pool 2%, at least")).toEqual(["12,345 USDC", "67,890 USDC"]);
    expect(row("Open-interest cap, share of that cost")).toEqual(["33.33%", "66.66%"]);
  });

  it("types no tier number into its text", () => {
    // Rendered with no factory, nothing is read, so no tier's numbers can appear anywhere.
    showDocs(false);
    const text = document.body.textContent!;
    expect(readContract).not.toHaveBeenCalled();
    for (const typed of ["3x", "5x", "16.67%", "2,000 USDC", "5,000 USDC", "24 hours old"]) {
      expect(text).not.toContain(typed);
    }
    expect(text).toMatch(/read from the market factory once the testnet deployment goes live/);
  });

  it("lists every address in the deployments file, each linked to the explorer", () => {
    const { deployments } = showDocs();
    const table = within(document.getElementById("contracts")!).getByRole("table", {
      name: "Elysium Testnet",
    });
    const expected = [
      ...Object.values(deployments.contracts),
      ...Object.values(deployments.external),
    ];
    const links = within(table)
      .getAllByRole("link")
      .filter((l) => /^0x/.test(l.textContent!));
    // Every contract, and the margin token the factory names.
    expect(links).toHaveLength(expected.length + 1);
    for (const address of expected) {
      const link = links.find((l) => l.textContent!.startsWith(address))!;
      expect(link.getAttribute("href")).toBe(`${TESTNET.EXPLORER_ADDRESS_PREFIX}${address}`);
      expect(link.getAttribute("rel")).toContain("noreferrer");
    }
    expect(TESTNET.EXPLORER_ADDRESS_PREFIX).toBe(
      "https://elysium.kinetiq.xyz/testnet-explorer/address/",
    );
  });

  it("gives the network's details and its margin token, as the factory names it", () => {
    showDocs();
    const table = within(document.getElementById("contracts")!).getByRole("table", {
      name: "Elysium Testnet",
    });
    const row = (label: string) =>
      within(table).getByRole("rowheader", { name: label }).closest("tr")!.textContent;
    expect(row("Chain ID")).toContain("99801");
    expect(row("RPC")).toContain("https://testnet-rpc.elysium.kinetiq.xyz");
    expect(row("Gas token")).toContain("HYPE");
    expect(row("Margin token")).toMatch(/USDC, 6 decimals: 0x[0-9a-fA-F]{40}/);
    expect(row("Explorer")).toContain("elysium.kinetiq.xyz/testnet-explorer");
  });

  it("lists no addresses before the deployment", () => {
    showDocs(false);
    const section = document.getElementById("contracts")!;
    const addressLinks = within(section)
      .queryAllByRole("link")
      .filter((l) => /^0x/.test(l.textContent!));
    expect(addressLinks).toHaveLength(0);
    expect(section.textContent).toMatch(/once the testnet deployment goes live/);
  });

  it("points developers to the SDK and deployments repositories, under the contracts", () => {
    showDocs();
    const section = within(document.getElementById("contracts")!);
    expect(
      section.getByRole("heading", { level: 3, name: "Building on Okean Perps" }),
    ).toBeTruthy();
    for (const [name, href] of [
      ["okean-perps-sdk", "https://github.com/okeanperps/okean-perps-sdk"],
      ["okean-perps-deployments", "https://github.com/okeanperps/okean-perps-deployments"],
    ]) {
      const link = section.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("says a trader can lose all their margin, and never more than they deposit", () => {
    showDocs();
    const risks = document.getElementById("risks")!.textContent!;
    expect(risks).toContain("Leveraged trading can lose all the margin you deposit");
    expect(risks).toContain("A trader cannot lose more than the margin held in that market");
    expect(document.body.textContent).not.toMatch(
      /beyond (your|the) deposit|more than you deposit/i,
    );
  });

  it("never mentions audits or reviews, before or after the tiers load", async () => {
    showDocs();
    expect(document.body.textContent).not.toMatch(/\baudit|\breview/i);
    await screen.findByRole(
      "table",
      { name: /read from the market factory/ },
      // The live table loads after the page, as it does in the browser.
      { timeout: 10_000 },
    );
    expect(document.body.textContent).not.toMatch(/\baudit|\breview/i);
  });
});

describe("the docs' Quantum accounts section", () => {
  it("says plainly what the account protects and what it does not, with no stronger claim", () => {
    showDocs();
    const section = document.getElementById("quantum-accounts")!;
    const text = section.textContent ?? "";
    expect(text).toContain("Your margin can only leave this account with a quantum-resistant key");
    expect(text).toContain("It protects the funds held in the account.");
    expect(text).toContain(
      "The chains themselves still use ordinary keys until their networks upgrade, and so do your wallet and everything held outside the account.",
    );
    expect(text).toContain("never sent anywhere and never stored on a server");
    expect(text).toContain("there is no way to replace it");
    expect(text).not.toMatch(/discard|burn/i);
    expect(text).toContain("It counts new deposits only.");
    expect(text).toContain("It starts again at midnight UTC");
    expect(text).toContain(
      "Margin and liquidity already deposited can still be lost through trades made with the everyday key",
    );
    expect(text).toContain("sign from one browser at a time");
    // The secret the user holds is the master secret, and the account can move to a new tree.
    expect(text).not.toMatch(/secret seed/i);
    expect(text).toContain("The master secret is 32 random bytes");
    expect(text).toContain(
      "The account page offers that move at any time and warns once 900 keys are used.",
    );
    expect(text).toContain("keeps the public part of the tree, never the master secret");
    expect(text).not.toMatch(/quantum-proof|quantum-safe|quantum-resistant exchange|audit/i);
    expect(within(section).getByRole("link", { name: "Open a quantum account" })).toBeTruthy();
  });
});
