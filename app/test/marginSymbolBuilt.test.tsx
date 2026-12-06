import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// A mainnet build whose scan read each factory's stablecoin symbol.
vi.stubEnv("OKEAN_MARGIN_SYMBOLS", JSON.stringify({ 4663: "USDG", 99901: "USDC" }));
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});

const { Stable } = await import("@/components/Stable");
const { RiskText } = await import("@/components/RiskNotice");
const store = await import("@/lib/marginToken");
const { selectNetwork } = await import("@/lib/selectedNetwork");
const { randomAddress } = await import("./fixtures");

describe("the stablecoin symbol read at build", () => {
  it("names the stablecoin before the live read, so prerendered copy does not change", () => {
    render(
      <p>
        <Stable /> · <RiskText />
      </p>,
    );
    const text = screen.getByText(/USDG ·/).textContent!;
    expect(text).toMatch(/^USDG · /);
    expect(text).toContain("all the USDG margin you deposit");
    expect(store.currentMarginSymbol()).toBe("USDG");
  });

  it("is for copy only: transactions still wait for the live read", () => {
    expect(store.builtMarginSymbol("robinhood")).toBe("USDG");
    expect(store.currentMarginToken()).toBeNull();
  });

  it("names each chain's own stablecoin, and yields to the live read", () => {
    render(<Stable />);
    act(() => selectNetwork("elysium"));
    expect(screen.getByText("USDC")).toBeTruthy();
    act(() =>
      store.setMarginToken("elysium", { address: randomAddress(), symbol: "USDC.e", decimals: 6 }),
    );
    expect(screen.getByText("USDC.e")).toBeTruthy();
    expect(screen.queryByText("USDG")).toBeNull();
  });
});
