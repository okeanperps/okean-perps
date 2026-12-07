import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/contracts", async () => (await import("./fixtures")).contractsModule());
vi.mock("@/hooks/useMarkets", () => ({
  useChainMarkets: () => ({ isPending: true, isError: false, data: undefined }),
  useIndexedMarkets: () => ({ byAddress: undefined, unavailable: true }),
}));

import { renderToStaticMarkup } from "react-dom/server";
import RootLayout, { viewport } from "@/app/layout";
import NotFound from "@/app/not-found";
import HomePage from "@/app/page";
import { AppShell } from "@/components/AppShell";
import { Logo } from "@/components/Logo";
import { Providers } from "@/components/Providers";
import { DEFAULT_THEME, THEME_KEY, themeInitScript } from "@/components/ThemeToggle";
import { messageOf } from "@/hooks/useWallet";
import { MARK_RING, MARK_WAVE } from "@/lib/brand";
import { tabIconSvg } from "@/lib/icons";
import { marginTokenRead } from "./fixtures";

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
    marginTokenRead("USDC");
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
    // The wallet code loads after the page, so the choice appears once it has.
    expect(
      await screen.findByRole("button", { name: "Browser wallet" }, { timeout: 10_000 }),
    ).toBeTruthy();
  });

  it("loads the wallet at start only for a browser that connected one here before", async () => {
    const loader = await import("@/lib/walletLoader");
    expect(loader.connectedBefore()).toBe(false);
    localStorage.setItem("okean.recentConnectorId", "injected");
    expect(loader.connectedBefore()).toBe(true);
  });

  it("explains a missing wallet in plain words", () => {
    const error = new Error("Provider not found.");
    error.name = "ProviderNotFoundError";
    expect(messageOf(error)).toMatch(/No browser wallet found/);
  });
});

/** Runs the inline script as the browser does before first paint, with a system preference. */
function firstPaint(system: "light" | "dark") {
  const original = window.matchMedia;
  const asked = vi.fn((query: string) => ({ matches: query.includes(system) }));
  window.matchMedia = asked as never;
  try {
    new Function(themeInitScript)();
  } finally {
    window.matchMedia = original;
  }
  return { theme: document.documentElement.dataset.theme, asked };
}

describe("theme", () => {
  it("is light on a first visit, even with a dark system setting", () => {
    const { theme, asked } = firstPaint("dark");
    expect(theme).toBe("light");
    // The system setting is never consulted.
    expect(asked).not.toHaveBeenCalled();
  });

  it("is dark after the visitor chose dark, and light again after choosing light", () => {
    localStorage.setItem(THEME_KEY, "dark");
    expect(firstPaint("light").theme).toBe("dark");
    localStorage.setItem(THEME_KEY, "light");
    expect(firstPaint("dark").theme).toBe("light");
    localStorage.setItem(THEME_KEY, "sepia");
    expect(firstPaint("dark").theme).toBe("light");
  });

  it("stays light when storage is blocked", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      expect(firstPaint("dark").theme).toBe("light");
    } finally {
      getItem.mockRestore();
    }
  });

  it("is served light, so the first paint never flashes dark", () => {
    const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
    expect(html).toMatch(/^<html lang="en" data-theme="light"[ >]/);
    // The script sits in the head, before the body is parsed or painted.
    expect(html.indexOf(themeInitScript)).toBeGreaterThan(html.indexOf("<head>"));
    expect(html.indexOf(themeInitScript)).toBeLessThan(html.indexOf("<body"));
    expect(DEFAULT_THEME).toBe("light");
    // The browser's own colours match the light page until the script has run.
    expect(viewport).toMatchObject({ themeColor: "#f8f7f4", colorScheme: "light" });
  });

  it("toggles both ways and remembers the choice for the next visit", async () => {
    document.documentElement.dataset.theme = "light";
    renderApp();
    const toDark = await screen.findByRole("button", { name: "Switch to dark theme" });
    await act(async () => fireEvent.click(toDark));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(firstPaint("light").theme).toBe("dark");

    const toLight = screen.getByRole("button", { name: "Switch to light theme" });
    await act(async () => fireEvent.click(toLight));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(screen.getByRole("button", { name: "Switch to dark theme" })).toBeTruthy();
  });
});

describe("the X and GitHub links", () => {
  it("are in the header beside the theme switch, and in the footer, with their labels", () => {
    renderApp();
    // The site's own header and footer, by their navigation: the landing page has a header too.
    const header = within(screen.getByRole("navigation", { name: "Main" }).closest("header")!);
    const footer = within(screen.getByRole("navigation", { name: "Footer" }).closest("footer")!);
    const expected = [
      ["Okean Perps on X", "https://x.com/okeanperps"],
      ["Okean Perps on GitHub", "https://github.com/okeanperps"],
    ] as const;
    for (const place of [header, footer]) {
      for (const [name, href] of expected) {
        const link = place.getByRole("link", { name });
        expect(link.getAttribute("href")).toBe(href);
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        // Both in the same icon-button style; the icon is drawn, not named twice.
        expect(link.className).toBe(place.getByRole("link", { name: expected[0][0] }).className);
        expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      }
    }
    // In the header: X, then GitHub, then the theme switch.
    const x = header.getByRole("link", { name: "Okean Perps on X" });
    const github = header.getByRole("link", { name: "Okean Perps on GitHub" });
    expect(x.nextElementSibling).toBe(github);
    expect(github.nextElementSibling).toBe(
      header.getByRole("button", { name: /Switch to .* theme/ }),
    );
    // In the footer: X, then GitHub.
    expect(footer.getByRole("link", { name: "Okean Perps on X" }).nextElementSibling).toBe(
      footer.getByRole("link", { name: "Okean Perps on GitHub" }),
    );
  });
});

describe("logo", () => {
  it("renders the mark with an accessible name", () => {
    render(<Logo />);
    const mark = screen.getByRole("img", { name: "Okean Perps" });
    const paths = [...mark.querySelectorAll("path")].map((p) => p.getAttribute("d"));
    expect(paths).toEqual([MARK_RING, MARK_WAVE]);
  });

  it("can be hidden when something else names it", () => {
    const { container } = render(<Logo decorative />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("names the header and footer links once, as Okean Perps", () => {
    renderApp();
    const home = screen.getAllByRole("link", { name: "Okean Perps" });
    expect(home).toHaveLength(2);
    expect(home[0]!.closest("header")).toBeTruthy();
    expect(home[1]!.closest("footer")).toBeTruthy();
  });

  it("draws the tab icon from the same mark", () => {
    const icon = tabIconSvg();
    expect(icon).toContain(`d="${MARK_RING}"`);
    expect(icon).toContain(`d="${MARK_WAVE}"`);
  });
});

describe("navigation", () => {
  it("has one Markets item, at /markets, and the logo for the landing page", () => {
    renderApp();
    const main = screen.getByRole("navigation", { name: "Main" });
    const labels = within(main)
      .getAllByRole("link")
      .map((l) => l.textContent);
    expect(labels.filter((l) => l === "Markets")).toHaveLength(1);
    expect(labels).not.toContain("Trade");
    expect(within(main).getByRole("link", { name: "Markets" }).getAttribute("href")).toMatch(
      /^\/markets\/?$/,
    );
    const footer = screen.getByRole("navigation", { name: "Footer" });
    expect(within(footer).getByRole("link", { name: "Markets" }).getAttribute("href")).toMatch(
      /^\/markets\/?$/,
    );
    const home = screen.getAllByRole("link").filter((l) => l.getAttribute("href") === "/");
    expect(home.length).toBeGreaterThan(0);
  });
});

describe("docs links", () => {
  it("are in the main nav and the footer", () => {
    renderApp();
    const main = screen.getByRole("navigation", { name: "Main" });
    const footer = screen.getByRole("navigation", { name: "Footer" });
    expect(within(main).getByRole("link", { name: "Docs" }).getAttribute("href")).toMatch(
      /^\/docs\/?$/,
    );
    expect(within(footer).getByRole("link", { name: "Docs" }).getAttribute("href")).toMatch(
      /^\/docs\/?$/,
    );
  });
});

describe("not-found page", () => {
  it("keeps the site's shell and theme, and links back in", () => {
    render(
      <Providers>
        <AppShell>
          <NotFound />
        </AppShell>
      </Providers>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "Markets" }).getAttribute("href")).toMatch(
      /^\/markets\/?$/,
    );
    expect(within(main).getByRole("link", { name: "Docs" }).getAttribute("href")).toMatch(
      /^\/docs\/?$/,
    );
    // Nothing on it restyles the page body, as the framework's default page does.
    expect(main.querySelector("style")).toBeNull();
  });
});
