import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real PrivyGate and PrivyHost, with Privy's own packages replaced by stand-ins. Like Privy's,
// the stand-in hook hands out new login and logout functions on every render, and renders again
// whenever the page does: the page's store must settle all the same.
const privy = vi.hoisted(() => ({ renders: 0, login: vi.fn(), ready: true }));
vi.mock("@/lib/privy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/privy")>();
  return { ...actual, PRIVY_APP_ID: "test-app-id" };
});
vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: ReactNode }) => children,
  usePrivy: () => {
    privy.renders += 1;
    return {
      ready: privy.ready,
      authenticated: false,
      login: () => privy.login(),
      logout: async () => undefined,
    };
  },
}));
vi.mock("@privy-io/wagmi", () => ({
  WagmiProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/walletPrivy", () => ({ wagmiConfig: {} }));
vi.mock("@/hooks/useWallet", async () => ({
  startWallet: () => undefined,
  useConnection: () => ({ status: "disconnected" }),
  useConnectors: () => [],
  useWalletActions: () => ({
    pending: false,
    error: null,
    run: async () => undefined,
    disconnectNow: async () => undefined,
  }),
}));

import { ConnectButton } from "@/components/ConnectButton";
import { Providers } from "@/components/Providers";
import { privyState, resetPrivy } from "@/lib/privy";

// The first test imports PrivyHost itself, which takes a while when every test file runs at once.
const FIRST_LOAD = { timeout: 10_000 };

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetPrivy();
  privy.renders = 0;
  privy.ready = true;
  privy.login.mockClear();
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => errors.mockRestore());

describe("Connect wallet with Privy loaded", () => {
  it("opens the login once, and the page settles without an update loop", async () => {
    render(
      <Providers>
        <ConnectButton />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => expect(privy.login).toHaveBeenCalledOnce(), FIRST_LOAD);
    await settles();
    expect(privyState().bridge).toMatchObject({ ready: true, authenticated: false });
  });

  it("settles while Privy is still starting, and waits to open the login", async () => {
    privy.ready = false;
    render(
      <Providers>
        <ConnectButton />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => expect(privyState().bridge).toMatchObject({ ready: false }), FIRST_LOAD);
    await settles();
    expect(privy.login).not.toHaveBeenCalled();
    expect(privyState().loginRequested).toBe(true);
  });
});

/** Privy's code renders a few times as it mounts, then stops, and React reports no loop. */
async function settles() {
  const settled = privy.renders;
  await new Promise((done) => setTimeout(done, 100));
  expect(privy.renders).toBe(settled);
  expect(settled).toBeLessThan(10);
  expect(errors).not.toHaveBeenCalledWith(expect.stringMatching(/Maximum update depth/));
  expect(screen.getByRole("button", { name: /Connect wallet|Connecting/ })).toBeTruthy();
}
