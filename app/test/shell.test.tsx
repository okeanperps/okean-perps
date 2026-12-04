import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/contracts", async () => (await import("./fixtures")).contractsModule());
vi.mock("@/hooks/useMarkets", () => ({
  useChainMarkets: () => ({ isPending: true, isError: false, data: undefined }),
  useIndexedMarkets: () => ({ byAddress: undefined, unavailable: true }),
}));

import HomePage from "@/app/page";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";
import { THEME_KEY, themeInitScript } from "@/components/ThemeToggle";
import { messageOf } from "@/hooks/useWallet";

function renderApp() {
  return render(
    <Providers>
      <AppShell>
        <HomePage />
      </AppShell>
    </Providers>,
  );
}

describe("app shell without a wallet", () => {
  it("shows the page, the connect button and no network warning", async () => {
    renderApp();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Perpetuals for every token, pool, meme and launch on Elysium",
      }),
    ).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Connect wallet" })).toBeTruthy();
    expect(screen.queryByText(/another network/)).toBeNull();
    expect(screen.getByText("Built on Elysium", { selector: "footer span" })).toBeTruthy();
  });

  it("lists the six features, with HyperCore marked as coming", () => {
    renderApp();
    const grid = screen.getByRole("heading", { name: "Margin in USDC" }).closest("ul")!;
    const items = within(grid).getAllByRole("listitem");
    expect(items).toHaveLength(6);
    const hyperCore = items.find((item) => item.textContent?.startsWith("HyperCore pricing"));
    expect(hyperCore?.textContent).toContain("Coming");
  });

  it("offers a browser wallet when none has announced itself", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Connect wallet" }));
    expect(screen.getByRole("button", { name: "Browser wallet" })).toBeTruthy();
  });

  it("explains a missing wallet in plain words", () => {
    const error = new Error("Provider not found.");
    error.name = "ProviderNotFoundError";
    expect(messageOf(error)).toMatch(/No browser wallet found/);
  });
});

describe("theme", () => {
  it("follows the system setting, then a stored choice", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("dark") })) as never;
    try {
      new Function(themeInitScript)();
      expect(document.documentElement.dataset.theme).toBe("dark");
      localStorage.setItem(THEME_KEY, "light");
      new Function(themeInitScript)();
      expect(document.documentElement.dataset.theme).toBe("light");
    } finally {
      window.matchMedia = original;
    }
  });

  it("toggles and remembers the choice", async () => {
    document.documentElement.dataset.theme = "light";
    renderApp();
    const toggle = await screen.findByRole("button", { name: "Switch to dark theme" });
    await act(async () => fireEvent.click(toggle));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeTruthy();
  });
});
