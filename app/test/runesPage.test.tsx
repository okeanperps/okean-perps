import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ query: "" }));
const wallet = vi.hoisted(() => ({ address: undefined as string | undefined }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  usePathname: () => "/runes/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => ({ address: wallet.address }) }));

import { NAV_LINKS } from "@/components/NavLinks";
import { EtchForm } from "@/components/runes/EtchForm";
import { MintBoard } from "@/components/runes/MintBoard";
import { RuneDetail } from "@/components/runes/RuneDetail";
import { RunesView } from "@/components/runes/RunesView";
import type { RuneNetworkState } from "@/hooks/useRunes";
import type { TxStep } from "@/hooks/useTransaction";
import { setMarginToken } from "@/lib/marginToken";
import { pageWalletNetwork } from "@/lib/pageWalletNetwork";
import { RUNE_NETWORK_KEYS, type Rune, type RuneWrites } from "@/lib/runes";
import { PUBLIC_PAGES } from "@/lib/site";
import { randomAddress, USDC, WAD } from "./fixtures";

const now = () => BigInt(Math.floor(Date.now() / 1000));
const etcher = randomAddress();
const market = randomAddress();

function rune(overrides: Partial<Rune> = {}): Rune {
  const t = now();
  return {
    id: 1n,
    name: "UNCOMMON•GOODS",
    symbol: "GOODS",
    etcher,
    terms: {
      amountPerMint: 1000n * WAD,
      mintCap: 100n,
      mintPrice: 2n * USDC,
      mintStart: t - 3_600n,
      mintEnd: t + 7_200n,
      premineBps: 250n,
      walletCap: 5n,
    },
    mints: 40n,
    status: { kind: "minting" },
    ...overrides,
  };
}

const stopped = (label: string): TxStep[] => [
  {
    label,
    send: async () => {
      throw new Error("stopped in test");
    },
  },
];

function fakeWrites(): RuneWrites & { [K in keyof RuneWrites]: ReturnType<typeof vi.fn> } {
  return {
    etch: vi.fn(() => stopped("Etch")),
    mint: vi.fn(() => stopped("Mint")),
    seal: vi.fn(() => stopped("Seal")),
    openMarket: vi.fn(() => stopped("Open the market")),
    refund: vi.fn(() => stopped("Refund")),
    claimCreatorFees: vi.fn(() => stopped("Claim")),
  };
}

function networkState(overrides: Partial<RuneNetworkState> = {}): RuneNetworkState {
  return {
    network: "elysium-testnet",
    launcher: randomAddress(),
    runes: [],
    minRaise: null,
    walletMints: null,
    writes: null,
    ...overrides,
  };
}

function show(node: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  cleanup();
  nav.query = "";
  wallet.address = undefined;
  act(() => {
    setMarginToken("elysium-testnet", { address: randomAddress(), symbol: "USDC", decimals: 6 });
  });
});

describe("the Runes page's place in the site", () => {
  it("has its own tab in the main nav and a place in the sitemap", () => {
    expect(NAV_LINKS).toContainEqual({ href: "/runes/", label: "Runes" });
    expect(PUBLIC_PAGES).toContain("/runes/");
  });

  it("serves a testnet build's own testnet only", () => {
    expect(RUNE_NETWORK_KEYS).toEqual(["elysium-testnet"]);
  });
});

describe("the mint board", () => {
  it("says what it will show while no rune launcher is deployed", () => {
    show(<MintBoard networks={[networkState({ launcher: null, runes: null })]} />);
    expect(
      screen.getByText(/The mint board fills once the rune launcher is deployed/),
    ).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows one card per rune: name, symbol, progress, mint price, what comes next and status", () => {
    const runes = [
      rune(),
      rune({ id: 2n, name: "DOG•GO", symbol: "DOG", mints: 100n, status: { kind: "mintedOut" } }),
      rune({
        id: 3n,
        name: "SEALED",
        symbol: "SEAL",
        mints: 100n,
        status: { kind: "sealed", opensAt: now() + 3_600n },
      }),
      rune({ id: 4n, name: "LIVE", symbol: "LIVE", mints: 100n, status: { kind: "open", market } }),
      rune({ id: 5n, name: "SHORT", symbol: "SHRT", status: { kind: "failed" } }),
    ];
    show(<MintBoard networks={[networkState({ runes })]} />);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(5);

    const first = within(cards[0]!);
    expect(first.getByRole("link", { name: "UNCOMMON•GOODS" }).getAttribute("href")).toBe(
      "/runes?rune=1",
    );
    expect(first.getByText("GOODS")).toBeTruthy();
    expect(first.getByRole("progressbar", { name: "Mints" }).getAttribute("aria-valuetext")).toBe(
      "40 of 100 mints",
    );
    expect(first.getByText("40.0%")).toBeTruthy();
    expect(first.getByText("2.00 USDC")).toBeTruthy();
    expect(first.getByText("1,000 GOODS")).toBeTruthy();
    expect(first.getByText("Minting")).toBeTruthy();
    expect(first.getByText(/^Ends \d{4}-\d\d-\d\d \d\d:\d\d UTC, in (2 h|1 h 59 m)$/)).toBeTruthy();

    expect(within(cards[1]!).getByText("Minted out")).toBeTruthy();
    expect(within(cards[2]!).getByText("Pool open")).toBeTruthy();
    expect(within(cards[2]!).getByText(/^Perp from .* UTC, in \d\d h \d\d m \d\d s$/)).toBeTruthy();
    expect(within(cards[3]!).getByText("Perp live")).toBeTruthy();
    expect(
      within(cards[3]!).getByRole("link", { name: "Trade LIVE on Markets" }).getAttribute("href"),
    ).toBe(`/markets?market=${market}`);
    expect(within(cards[4]!).getByText("Failed")).toBeTruthy();
    expect(within(cards[4]!).getByText(/refunds open/)).toBeTruthy();
  });
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("the etch form", () => {
  it("checks the name as it is typed, spacers and all", () => {
    show(<EtchForm networks={[networkState()]} />);
    type("Name", "uncommon.goods");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("UNCOMMON•GOODS");
    const rules = within(screen.getByRole("list", { name: "Name rules" })).getAllByRole("listitem");
    expect(rules.map((r) => r.dataset.ok)).toEqual(["true", "true", "true", "true"]);
    expect(rules[2]!.textContent).toContain("13 so far");

    type("Name", "dog..go");
    const after = within(screen.getByRole("list", { name: "Name rules" })).getAllByRole("listitem");
    expect(after[1]!.dataset.ok).toBe("false");
    expect(after[1]!.textContent).toContain("(not met)");
  });

  it("says a name is taken when a rune already has its letters, however spaced", () => {
    show(<EtchForm networks={[networkState({ runes: [rune()], writes: fakeWrites() })]} />);
    type("Name", "UNCOMMONGOODS");
    type("Symbol", "UG");
    const taken = within(screen.getByRole("list", { name: "Name rules" })).getAllByRole(
      "listitem",
    )[3]!;
    expect(taken.dataset.ok).toBe("false");
    expect((screen.getByRole("button", { name: /^Etch/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows the raise and its minimum in plain words, and previews the card", () => {
    show(<EtchForm networks={[networkState({ minRaise: 5_000n * USDC })]} />);
    expect(screen.getByText(/^Raise needed:/).textContent).toContain(
      "10,000.00 USDC (10,000 mints × 1.00 USDC)",
    );
    expect(
      screen.getByText(/the launcher takes no raise below its minimum: 5,000.00 USDC\./),
    ).toBeTruthy();
    expect(
      screen.getByText(/The card shows here once the name and terms are complete/),
    ).toBeTruthy();

    type("Name", "uncommon.goods");
    type("Symbol", "goods");
    const preview = within(screen.getByRole("article"));
    expect(preview.getByRole("heading", { name: "UNCOMMON•GOODS" })).toBeTruthy();
    expect(preview.queryByRole("link")).toBeNull();
    expect(preview.getByText("GOODS")).toBeTruthy();
    expect(preview.getByText("Minting")).toBeTruthy();
    expect(preview.getByText(/^Opens .* UTC, in 1 h$/)).toBeTruthy();

    type(/Mint price/, "0.4");
    expect(screen.getByRole("alert").textContent).toBe(
      "The raise is below the smallest the launcher takes.",
    );
  });

  it("starts above the launcher's minimum raise, read from the launcher", () => {
    const { rerender } = show(<EtchForm networks={[networkState({ minRaise: null })]} />);
    expect(screen.getByText(/^Raise needed:/).textContent).toContain("10,000 mints × 1.00 USDC");
    // The minimum arrives: the untouched mint cap follows it, with no warning.
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <EtchForm networks={[networkState({ minRaise: 21_903_456_789n })]} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/^Raise needed:/).textContent).toContain(
      "22,000.00 USDC (22,000 mints × 1.00 USDC)",
    );
    expect((screen.getByLabelText("Mint cap (mints)") as HTMLInputElement).value).toBe("22000");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/below the smallest the launcher takes/)).toBeNull();
    // A typed mint cap is the visitor's own, and is checked against the minimum.
    type("Mint cap (mints)", "20000");
    expect(screen.getByRole("alert").textContent).toBe(
      "The raise is below the smallest the launcher takes.",
    );
  });

  it("keeps the button off until the launcher is deployed", () => {
    show(<EtchForm networks={[networkState({ launcher: null, runes: null })]} />);
    type("Name", "DOG");
    type("Symbol", "DOG");
    expect((screen.getByRole("button", { name: "Etch DOG" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/Etching opens once the rune launcher is deployed on/)).toBeTruthy();
    expect(screen.getByText(/Not taken by another rune: checked once/)).toBeTruthy();
  });

  it("etches the name, symbol and terms as typed", () => {
    const writes = fakeWrites();
    show(<EtchForm networks={[networkState({ writes })]} />);
    type("Name", "dog.go");
    type("Symbol", "dog");
    fireEvent.click(screen.getByRole("button", { name: "Etch DOG•GO" }));
    expect(writes.etch).toHaveBeenCalledTimes(1);
    const input = writes.etch.mock.calls[0]![0];
    expect(input.name).toBe("DOG•GO");
    expect(input.symbol).toBe("DOG");
    expect(input.terms).toMatchObject({
      amountPerMint: 1000n * WAD,
      mintCap: 10_000n,
      mintPrice: USDC,
      premineBps: 0n,
      walletCap: 10n,
    });
    expect(input.terms.mintEnd - input.terms.mintStart).toBe(86_400n);
  });
});

describe("a rune's page", () => {
  it("mints with the cost shown and the wallet's cap kept", () => {
    const writes = fakeWrites();
    wallet.address = randomAddress();
    show(
      <RuneDetail
        state={networkState({ runes: [rune()], writes, walletMints: new Map([[1n, 2n]]) })}
        id={1n}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "UNCOMMON•GOODS" })).toBeTruthy();
    expect(screen.getByText("2.5%")).toBeTruthy();
    const box = within(screen.getByRole("region", { name: "Mint" }));
    expect(box.getByText("2.00 USDC")).toBeTruthy();
    expect(box.getByText("5 mints, 2 made")).toBeTruthy();
    fireEvent.change(box.getByLabelText("Mints"), { target: { value: "4" } });
    expect(box.getByText("8.00 USDC")).toBeTruthy();
    expect(box.getByText("This wallet can make 3 more mints at most.")).toBeTruthy();
    expect((box.getByRole("button", { name: "Mint GOODS" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(box.getByLabelText("Mints"), { target: { value: "3" } });
    fireEvent.click(box.getByRole("button", { name: "Mint GOODS" }));
    expect(writes.mint).toHaveBeenCalledWith(expect.objectContaining({ id: 1n }), 3n);
    expect(screen.queryByRole("button", { name: "Seal" })).toBeNull();
  });

  it("lets anyone seal a minted-out rune", () => {
    const writes = fakeWrites();
    show(
      <RuneDetail
        state={networkState({
          runes: [rune({ mints: 100n, status: { kind: "mintedOut" } })],
          writes,
        })}
        id={1n}
      />,
    );
    expect(screen.queryByRole("region", { name: "Mint" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Seal" }));
    expect(writes.seal).toHaveBeenCalledTimes(1);
  });

  it("offers to open the market only once the watch period is over", () => {
    const writes = fakeWrites();
    const sealed = (opensAt: bigint) =>
      networkState({ runes: [rune({ mints: 100n, status: { kind: "sealed", opensAt } })], writes });
    const { unmount } = show(<RuneDetail state={sealed(now() + 600n)} id={1n} />);
    expect(screen.getByText("Pool open")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open the market" })).toBeNull();
    unmount();
    show(<RuneDetail state={sealed(now() - 1n)} id={1n} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the market" }));
    expect(writes.openMarket).toHaveBeenCalledTimes(1);
  });

  it("opens refunds when the rune failed", () => {
    const writes = fakeWrites();
    wallet.address = randomAddress();
    show(
      <RuneDetail
        state={networkState({
          runes: [rune({ status: { kind: "failed" } })],
          writes,
          walletMints: new Map([[1n, 3n]]),
        })}
        id={1n}
      />,
    );
    expect(screen.getByText(/this wallet made 3 mints, 6.00 USDC/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take my refund" }));
    expect(writes.refund).toHaveBeenCalledTimes(1);
  });

  it("lets only the etcher claim creator fees", () => {
    const writes = fakeWrites();
    const live = networkState({
      runes: [rune({ mints: 100n, status: { kind: "open", market } })],
      writes,
    });
    wallet.address = randomAddress();
    const { unmount } = show(<RuneDetail state={live} id={1n} />);
    expect(screen.getByRole("link", { name: "Trade GOODS on Markets" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Claim creator fees" })).toBeNull();
    unmount();
    wallet.address = etcher;
    show(<RuneDetail state={live} id={1n} />);
    fireEvent.click(screen.getByRole("button", { name: "Claim creator fees" }));
    expect(writes.claimCreatorFees).toHaveBeenCalledTimes(1);
  });

  it("says when the rune cannot be read yet, or does not exist", () => {
    const { unmount } = show(
      <RuneDetail state={networkState({ launcher: null, runes: null })} id={7n} />,
    );
    expect(
      screen.getByText(/This rune shows here once the rune launcher is deployed/),
    ).toBeTruthy();
    unmount();
    show(<RuneDetail state={networkState({ runes: [rune()] })} id={7n} />);
    expect(screen.getByText(/No rune 7 has been etched/)).toBeTruthy();
  });
});

describe("the page's link", () => {
  it("shows the board and the etch form without a rune, and reads nothing on-chain", () => {
    show(<RunesView />);
    expect(screen.getByRole("heading", { name: "Mint board" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Etch a rune" })).toBeTruthy();
    expect(
      screen.getByText(/The mint board fills once the rune launcher is deployed/),
    ).toBeTruthy();
  });

  it("opens a rune's page from ?rune=, and refuses a link that names no rune", () => {
    nav.query = "rune=12";
    const { unmount } = show(<RunesView />);
    expect(screen.getByRole("heading", { name: "Rune 12" })).toBeTruthy();
    unmount();
    nav.query = "rune=abc";
    show(<RunesView />);
    expect(screen.getByRole("heading", { name: "Rune not found" })).toBeTruthy();
  });

  it("points the network banner at the testnet, and lets go when the page closes", () => {
    const home = show(<RunesView />);
    expect(pageWalletNetwork()).toEqual({
      network: "elysium-testnet",
      name: "Elysium testnet",
      purpose: "to etch and mint runes; the runes still show without it",
    });
    home.unmount();
    expect(pageWalletNetwork()).toBeNull();
    nav.query = "rune=12";
    const page = show(<RunesView />);
    expect(pageWalletNetwork()?.network).toBe("elysium-testnet");
    page.unmount();
    expect(pageWalletNetwork()).toBeNull();
  });
});
