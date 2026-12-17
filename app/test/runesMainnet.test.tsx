import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// A mainnet build, made before any deployment: runes are on its demo networks only.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});
vi.mock("@/lib/contracts", async () => (await import("./fixtures")).noContractsModule());
const nav = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  usePathname: () => "/runes/",
  useRouter: () => ({ push: vi.fn() }),
}));

import DocsPage from "@/app/docs/page";
import HomePage from "@/app/page";
import RunesPage from "@/app/runes/page";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";
import { pageWalletNetwork } from "@/lib/pageWalletNetwork";
import { RUNE_NETWORK_KEYS, runeNetworkFor } from "@/lib/runes";

function show(page: ReactNode) {
  return render(
    <Providers>
      <AppShell>{page}</AppShell>
    </Providers>,
  );
}

describe("Runes in a mainnet build", () => {
  it("serves the demo networks only, never a main network", () => {
    expect(RUNE_NETWORK_KEYS).toEqual(["robinhood-demo", "elysium-demo"]);
    expect(runeNetworkFor("46630")).toBe("robinhood-demo");
    expect(runeNetworkFor("99801")).toBe("elysium-demo");
    expect(runeNetworkFor("4663")).toBeNull();
    expect(runeNetworkFor(null)).toBeNull();
  });

  it("leads with the headline and the credit, and names each testnet it runs on", async () => {
    show(<RunesPage />);
    await screen.findByRole("button", { name: "Connect wallet" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Etch it. Mint it. Long it.",
    );
    const credit = screen.getByRole("link", { name: "Etchy" });
    expect(credit.getAttribute("href")).toBe("https://etchy.fun");
    expect(credit.closest("p")!.textContent).toBe("Runes-style launches, inspired by Etchy.");
    expect(screen.getByText(/^Runes are etched and minted on/).textContent).toBe(
      "Runes are etched and minted on Robinhood Chain testnet and Elysium testnet, with test tokens of no value. Times are in UTC.",
    );
    // One board per testnet, each empty until its rune launcher is deployed.
    for (const chain of ["Robinhood Chain testnet", "Elysium testnet"]) {
      const board = screen.getByRole("region", { name: chain });
      expect(within(board).getByText(/fills once the rune launcher is deployed/)).toBeTruthy();
    }
    // The etch form asks which testnet.
    const choice = within(screen.getByRole("group", { name: "Network" }));
    expect(choice.getAllByRole("radio")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/audit/i);
  });

  it("sends the wallet to the testnet picked in the etch form or the rune's own, never a mainnet", async () => {
    const page = show(<RunesPage />);
    await screen.findByRole("button", { name: "Connect wallet" });
    expect(pageWalletNetwork()?.network).toBe("robinhood-demo");
    expect(pageWalletNetwork()?.name).toBe("Robinhood Chain testnet");
    act(() => {
      fireEvent.click(screen.getByRole("radio", { name: "Elysium testnet" }));
    });
    expect(pageWalletNetwork()?.network).toBe("elysium-demo");
    expect(pageWalletNetwork()?.name).toBe("Elysium testnet");
    page.unmount();
    expect(pageWalletNetwork()).toBeNull();

    nav.query = "rune=3&chain=99801";
    const rune = show(<RunesPage />);
    await screen.findByRole("button", { name: "Connect wallet" });
    expect(pageWalletNetwork()?.network).toBe("elysium-demo");
    rune.unmount();
    nav.query = "";
  });

  it("points to the Runes page from the home page and explains it in the docs", async () => {
    const home = show(<HomePage />);
    await screen.findByRole("button", { name: "Connect wallet" });
    const teaser = screen.getByRole("region", { name: "Etch it. Mint it. Long it." });
    expect(
      within(teaser).getByRole("link", { name: "See the mint board" }).getAttribute("href"),
    ).toMatch(/^\/runes\/?$/);
    home.unmount();

    show(<DocsPage />);
    await screen.findByRole("button", { name: "Connect wallet" });
    const section = screen.getByRole("region", { name: "Runes launches" });
    expect(within(section).getByRole("link", { name: "Demo markets" }).getAttribute("href")).toBe(
      "#demo-markets",
    );
    expect(section.textContent).toContain("UNCOMMON•GOODS and UNCOMMONGOODS are the same rune");
    expect(section.textContent).not.toMatch(/testnet|audit/i);
  });
});
