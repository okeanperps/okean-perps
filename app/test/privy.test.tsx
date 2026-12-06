import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A build with a Privy App ID. Privy's own code is replaced by a stand-in that reports what the
// page asked of it, so nothing here talks to Privy.
const host = vi.hoisted(() => ({
  mounted: 0,
  login: vi.fn(),
  logout: vi.fn(async () => undefined),
  authenticated: false,
}));
vi.mock("@/lib/privy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/privy")>();
  return { ...actual, PRIVY_APP_ID: "test-app-id" };
});
vi.mock("@/components/PrivyHost", async () => {
  const { useEffect } = await import("react");
  const { setPrivyBridge } = await import("@/lib/privy");
  return {
    default: function StandIn({ appId }: { appId: string }) {
      useEffect(() => {
        host.mounted += 1;
        setPrivyBridge({
          ready: true,
          authenticated: host.authenticated,
          login: host.login,
          logout: host.logout,
        });
      }, []);
      return <p data-testid="privy-host">{appId}</p>;
    },
  };
});
const wallet = vi.hoisted(() => ({
  connection: { status: "disconnected" } as {
    status: string;
    address?: string;
    connector?: { id: string; name: string };
  },
  disconnectNow: vi.fn(async () => undefined),
}));
vi.mock("@/hooks/useWallet", async () => {
  const { useCallback, useState } = await import("react");
  return {
    startWallet: () => undefined,
    useConnection: () => wallet.connection,
    useConnectors: () => [],
    useWalletActions: () => {
      const [error, setError] = useState<string | null>(null);
      const run = useCallback(async (action: () => Promise<unknown>) => {
        try {
          await action();
        } catch (e) {
          setError(String(e));
        }
      }, []);
      return { pending: false, error, run, disconnectNow: wallet.disconnectNow };
    },
  };
});

import { ConnectButton } from "@/components/ConnectButton";
import { Providers } from "@/components/Providers";
import {
  parsePrivyAppId,
  privySessionBefore,
  privyState,
  rememberPrivySession,
  requestLogin,
  resetPrivy,
  setPrivyBridge,
  startPrivy,
} from "@/lib/privy";
import { buildChains, chainFor } from "@/lib/chain";
import { activeWallet, privyConfig } from "@/lib/privyConfig";
import type { ConnectedWallet, User } from "@privy-io/react-auth";

function app() {
  return render(
    <Providers>
      <ConnectButton />
    </Providers>,
  );
}

beforeEach(() => {
  resetPrivy();
  host.mounted = 0;
  host.authenticated = false;
  host.login.mockClear();
  host.logout.mockClear();
  wallet.connection = { status: "disconnected" };
  wallet.disconnectNow.mockClear();
});

describe("the Privy App ID", () => {
  it("is optional, and taken as given", () => {
    expect(parsePrivyAppId(undefined)).toBeNull();
    expect(parsePrivyAppId("  ")).toBeNull();
    expect(parsePrivyAppId(" clabc123def456ghi789jkl0 ")).toBe("clabc123def456ghi789jkl0");
  });

  it("is never an App Secret: a value that looks like one fails the build", () => {
    expect(() => parsePrivyAppId("privy_app_secret_abc")).toThrow(/Never put the App Secret/);
    expect(() => parsePrivyAppId("a".repeat(80))).toThrow();
    expect(() => parsePrivyAppId("has spaces in it")).toThrow();
  });

  it("is empty in the example settings, which name no secret", () => {
    const example = readFileSync(resolve(import.meta.dirname, "../.env.example"), "utf8");
    expect(example).toMatch(/^NEXT_PUBLIC_PRIVY_APP_ID=$/m);
    expect(example).not.toMatch(/^[A-Z_]*SECRET[A-Z_]*=/m);
  });
});

describe("Privy's settings", () => {
  it("use our own chains and start on the selected network", () => {
    const config = privyConfig("elysium-testnet", "dark");
    expect(config.supportedChains!.map((c) => c.id)).toEqual([99801]);
    expect(config.defaultChain!.id).toBe(99801);
    // Our own chain definitions, not a library's.
    expect(config.defaultChain).toBe(chainFor("elysium-testnet"));
    expect(config.supportedChains).toEqual([...buildChains]);
  });

  it("make an embedded wallet for a visitor who signs in without one", () => {
    const config = privyConfig("elysium-testnet", "light");
    expect(config.embeddedWallets?.ethereum?.createOnLogin).toBe("users-without-wallets");
    expect(config.appearance).toEqual({
      theme: "light",
      accentColor: "#006967",
      walletChainType: "ethereum-only",
    });
  });
});

describe("loading Privy", () => {
  it("waits for a click: nothing of Privy loads with the page", async () => {
    app();
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByTestId("privy-host")).toBeNull();
    expect(privyState().wanted).toBe(false);
  });

  it("loads on Connect wallet and opens the login once it is ready", async () => {
    app();
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(await screen.findByTestId("privy-host")).toBeTruthy();
    expect(screen.getByTestId("privy-host").textContent).toBe("test-app-id");
    await waitFor(() => expect(host.login).toHaveBeenCalledOnce());
  });

  it("brings back an earlier login once the page has settled, without opening the login", async () => {
    rememberPrivySession(true);
    host.authenticated = true;
    app();
    expect(screen.queryByTestId("privy-host")).toBeNull();
    expect(await screen.findByTestId("privy-host", {}, { timeout: 4_000 })).toBeTruthy();
    expect(host.login).not.toHaveBeenCalled();
  });

  it("loads once, however often it is asked", () => {
    startPrivy();
    startPrivy();
    requestLogin();
    expect(privyState()).toMatchObject({ wanted: true, loginRequested: true });
  });
});

describe("opening the login", () => {
  it("opens the login only when Privy is ready, and only for a visitor not signed in", () => {
    const login = vi.fn();
    requestLogin();
    setPrivyBridge({ ready: false, authenticated: false, login, logout: async () => undefined });
    expect(login).not.toHaveBeenCalled();
    setPrivyBridge({ ready: true, authenticated: false, login, logout: async () => undefined });
    expect(login).toHaveBeenCalledOnce();
    expect(privyState().loginRequested).toBe(false);

    const again = vi.fn();
    requestLogin();
    setPrivyBridge({
      ready: true,
      authenticated: true,
      login: again,
      logout: async () => undefined,
    });
    expect(again).not.toHaveBeenCalled();
  });

  it("remembers a login for the next visit, and forgets it on sign-out", () => {
    const bridge = { login: vi.fn(), logout: async () => undefined };
    setPrivyBridge({ ...bridge, ready: true, authenticated: true });
    expect(privySessionBefore()).toBe(true);
    setPrivyBridge({ ...bridge, ready: true, authenticated: false });
    expect(privySessionBefore()).toBe(false);
  });
});

describe("the connect button with Privy", () => {
  it("shows the wallet once connected and signs out of Privy on Disconnect", async () => {
    wallet.connection = {
      status: "connected",
      address: "0x1234567890123456789012345678901234567890",
      connector: { id: "io.privy.wallet", name: "Privy" },
    };
    setPrivyBridge({ ready: true, authenticated: true, login: host.login, logout: host.logout });
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole("button", { name: /0x1234/ }));
    expect(screen.getByText("Connected with Privy")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    });
    expect(host.logout).toHaveBeenCalledOnce();
    expect(wallet.disconnectNow).toHaveBeenCalledOnce();
  });

  it("says Connecting while a signed-in visitor's wallet is being set up", () => {
    setPrivyBridge({ ready: true, authenticated: true, login: host.login, logout: host.logout });
    render(<ConnectButton />);
    expect(screen.getByRole("button", { name: "Connecting…" })).toHaveProperty("disabled", true);
  });
});

describe("Privy's code", () => {
  it("is imported only by the modules that load lazily", () => {
    const src = resolve(import.meta.dirname, "../src");
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === "generated" ? [] : files(path);
        return /\.tsx?$/.test(name) ? [path] : [];
      });
    const importers = files(src)
      .filter((f) => /from "@privy-io\//.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(src.length + 1).replaceAll("\\", "/"))
      .sort();
    expect(importers).toEqual([
      "components/PrivyHost.tsx",
      "lib/privyConfig.ts",
      "lib/walletPrivy.ts",
    ]);
    // The settings use Privy's types only.
    expect(readFileSync(join(src, "lib/privyConfig.ts"), "utf8")).toMatch(
      /^import type \{[^}]+\} from "@privy-io\/react-auth";$/m,
    );
  });
});

describe("which wallet connects", () => {
  const browserWallet = {
    address: "0xAbC0000000000000000000000000000000000001",
  } as ConnectedWallet;
  const embedded = { address: "0x00000000000000000000000000000000000000e2" } as ConnectedWallet;
  const signedIn = (...addresses: string[]) =>
    ({
      linkedAccounts: [
        { type: "email", address: "someone@example.com" },
        ...addresses.map((address) => ({ type: "wallet", address })),
      ],
    }) as unknown as User;

  it("none before sign-in, even a browser wallet that already knows this site", () => {
    expect(activeWallet({ wallets: [browserWallet, embedded], user: null })).toBeUndefined();
  });

  it("only a wallet the signed-in user picked through Privy", () => {
    // A browser wallet the user did not sign in with stays out.
    expect(
      activeWallet({ wallets: [browserWallet, embedded], user: signedIn(embedded.address) }),
    ).toBe(embedded);
    // Linked wallets compare without regard to letter case.
    expect(
      activeWallet({
        wallets: [browserWallet],
        user: signedIn(browserWallet.address.toLowerCase()),
      }),
    ).toBe(browserWallet);
    expect(activeWallet({ wallets: [browserWallet], user: signedIn() })).toBeUndefined();
  });

  it("is what the page hands to Privy's wagmi connection", () => {
    const host = readFileSync(
      resolve(import.meta.dirname, "../src/components/PrivyHost.tsx"),
      "utf8",
    );
    expect(host).toMatch(
      /<WagmiProvider config=\{wagmiConfig\} setActiveWalletForWagmi=\{activeWallet\}>/,
    );
  });

  it("Connect wallet only opens the login: nothing connects from the click", async () => {
    app();
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await waitFor(() => expect(host.login).toHaveBeenCalledOnce());
    expect(wallet.disconnectNow).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /0x/ })).toBeNull();
  });
});

describe("staying connected across page loads", () => {
  const connected = {
    status: "connected",
    address: "0x1234567890123456789012345678901234567890",
    connector: { id: "io.privy.wallet", name: "Privy" },
  };

  it("says Connecting, not Connect wallet, while an earlier login comes back", async () => {
    rememberPrivySession(true);
    app();
    expect(await screen.findByRole("button", { name: "Connecting…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull();
    expect(screen.queryByTestId("privy-host")).toBeNull();
  });

  it("brings the wallet back on the next load", async () => {
    // Signed in on one page...
    setPrivyBridge({ ready: true, authenticated: true, login: host.login, logout: host.logout });
    expect(privySessionBefore()).toBe(true);
    // ...and the next page starts from nothing but what the browser kept.
    resetPrivy();
    host.authenticated = true;
    wallet.connection = connected;
    app();
    expect(await screen.findByTestId("privy-host", {}, { timeout: 4_000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: /0x1234/ })).toBeTruthy();
    expect(host.login).not.toHaveBeenCalled();
  });

  it("shows Connect wallet once Privy finds the earlier login has ended", async () => {
    rememberPrivySession(true);
    host.authenticated = false;
    app();
    expect(await screen.findByTestId("privy-host", {}, { timeout: 4_000 })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Connect wallet" })).toBeTruthy();
    expect(privySessionBefore()).toBe(false);
  });

  it("Disconnect signs out, and the next load starts disconnected", async () => {
    wallet.connection = connected;
    setPrivyBridge({ ready: true, authenticated: true, login: host.login, logout: host.logout });
    const { unmount } = render(<ConnectButton />);
    fireEvent.click(screen.getByRole("button", { name: /0x1234/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    });
    expect(host.logout).toHaveBeenCalledOnce();
    expect(wallet.disconnectNow).toHaveBeenCalledOnce();
    expect(privySessionBefore()).toBe(false);
    unmount();

    resetPrivy();
    wallet.connection = { status: "disconnected" };
    app();
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeTruthy();
    expect(privyState().wanted).toBe(false);
  });
});
