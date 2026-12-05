import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A mainnet build with a connected wallet, whose chain each test sets.
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return { ...actual, ...actual.buildFor("mainnet") };
});

const wallet = vi.hoisted(() => ({
  connection: { status: "connected", chainId: 4663 } as { status: string; chainId?: number },
  switchToSelected: vi.fn(async () => undefined),
}));
vi.mock("@/hooks/useWallet", () => ({
  useConnection: () => wallet.connection,
  useWalletActions: () => ({
    pending: false,
    error: null,
    switchToSelected: wallet.switchToSelected,
  }),
}));

import { NetworkBanner } from "@/components/NetworkBanner";
import { NetworkSwitch } from "@/components/NetworkSwitch";
import { selectedNetworkKey } from "@/lib/selectedNetwork";

function header() {
  return render(
    <>
      <NetworkSwitch />
      <NetworkBanner />
    </>,
  );
}

function choose(key: string) {
  act(() => {
    fireEvent.change(screen.getByRole("combobox", { name: "Network" }), {
      target: { value: key },
    });
  });
}

beforeEach(() => {
  wallet.connection = { status: "connected", chainId: 4663 };
  wallet.switchToSelected.mockClear();
});

describe("network switch with a wallet", () => {
  it("asks a connected wallet to move to the chosen chain", () => {
    header();
    expect(screen.queryByRole("status")).toBeNull();
    choose("elysium");
    expect(selectedNetworkKey()).toBe("elysium");
    expect(wallet.switchToSelected).toHaveBeenCalledTimes(1);
  });

  it("offers the switch again while the wallet stays on the other chain", () => {
    header();
    choose("elysium");
    // The wallet declined: it is still on Robinhood Chain.
    expect(screen.getByRole("status").textContent).toContain("Switch to Elysium to trade");
    fireEvent.click(screen.getByRole("button", { name: "Switch to Elysium" }));
    expect(wallet.switchToSelected).toHaveBeenCalledTimes(2);
  });

  it("asks nothing of a wallet already on the chosen chain", () => {
    wallet.connection = { status: "connected", chainId: 99901 };
    header();
    choose("elysium");
    expect(wallet.switchToSelected).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks nothing when no wallet is connected", () => {
    wallet.connection = { status: "disconnected" };
    header();
    choose("elysium");
    expect(selectedNetworkKey()).toBe("elysium");
    expect(wallet.switchToSelected).not.toHaveBeenCalled();
  });
});
