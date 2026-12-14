import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { UnknownRpcError, UserRejectedRequestError, type Hash } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeTx, useTransaction, type TxStep } from "@/hooks/useTransaction";

const wallet = vi.hoisted(() => ({
  waitForTransactionReceipt: vi.fn(async (..._args: unknown[]) => ({ status: "success" })),
}));
vi.mock("@/lib/walletLoader", () => ({
  loadWallet: async () => ({ config: {}, core: wallet }),
}));
// No waiting between tries in tests.
vi.mock("@/lib/rpc", async (original) => ({
  ...(await original<typeof import("@/lib/rpc")>()),
  retryWait: () => 0,
}));

const HASH = `0x${"ab".repeat(32)}` as Hash;

/** What Elysium's RPC answers a burst with, as a wallet passes it on. */
function refused() {
  return new UnknownRpcError(Object.assign(new Error("Rate Limit Exceeded"), { code: -32017 }));
}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

function setup() {
  return renderHook(() => useTransaction(), { wrapper });
}

beforeEach(() => {
  wallet.waitForTransactionReceipt.mockReset();
  wallet.waitForTransactionReceipt.mockImplementation(async () => ({ status: "success" }));
});

describe("running a trade's steps", () => {
  it("sends nothing more on a second press while the first is going", async () => {
    let release!: (hash: Hash) => void;
    const send = vi.fn(() => new Promise<Hash>((resolve) => (release = resolve)));
    const { result } = setup();
    let first!: Promise<boolean>;
    let second!: boolean;
    await act(async () => {
      first = result.current.run([{ label: "Buy", send }]);
      second = await result.current.run([{ label: "Buy", send }]);
    });
    expect(second).toBe(false);
    await act(async () => {
      release(HASH);
      expect(await first).toBe(true);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.current.state.status).toBe("done");
  });

  it("tries a refused step again on its own once the chain shows it has not gone through", async () => {
    const send = vi
      .fn<() => Promise<Hash>>()
      .mockRejectedValueOnce(refused())
      .mockResolvedValue(HASH);
    const done = vi.fn(async () => false);
    const { result } = setup();
    await act(async () => {
      expect(await result.current.run([{ label: "Add margin", send, done }])).toBe(true);
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("never sends again a step the chain shows went through", async () => {
    const send = vi.fn<() => Promise<Hash>>().mockRejectedValue(refused());
    const done = vi.fn(async () => true);
    const next = vi.fn(async () => HASH);
    const { result } = setup();
    await act(async () => {
      const steps: TxStep[] = [
        { label: "Add margin", send, done },
        { label: "Buy", send: next },
      ];
      expect(await result.current.run(steps)).toBe(true);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not retry a request declined in the wallet, and goes on from the failed step", async () => {
    const allow = vi.fn(async () => HASH);
    const deposit = vi.fn(async () => HASH);
    const buy = vi
      .fn<() => Promise<Hash>>()
      .mockRejectedValueOnce(new UserRejectedRequestError(new Error("declined")))
      .mockResolvedValue(HASH);
    const buyDone = vi.fn(async () => false);
    const steps: TxStep[] = [
      { label: "Allow tUSDC", send: allow },
      { label: "Add margin", send: deposit },
      { label: "Buy", send: buy, done: buyDone },
    ];
    const { result } = setup();
    await act(async () => {
      expect(await result.current.run(steps)).toBe(false);
    });
    expect(buy).toHaveBeenCalledTimes(1);
    expect(result.current.state).toMatchObject({ status: "error", step: 2, label: "Buy" });
    // Counted from the run, whatever the form shows now.
    expect(describeTx(result.current.state, "Trade done.")).toBe(
      'Step 3 of 3: "Buy" failed. You cancelled the request in your wallet.',
    );
    await act(async () => {
      expect(await result.current.retry()).toBe(true);
    });
    // Allowed and deposited once: only the trade goes again, after the chain is asked.
    expect(allow).toHaveBeenCalledTimes(1);
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(buyDone).toHaveBeenCalledTimes(1);
    expect(buy).toHaveBeenCalledTimes(2);
  });

  it("waits again for a sent transaction it lost track of, rather than sending another", async () => {
    wallet.waitForTransactionReceipt.mockRejectedValue(refused());
    const deposit = vi.fn(async () => HASH);
    const { result } = setup();
    await act(async () => {
      expect(await result.current.run([{ label: "Add margin", send: deposit }])).toBe(false);
    });
    expect(result.current.state.status).toBe("error");
    wallet.waitForTransactionReceipt.mockReset();
    wallet.waitForTransactionReceipt.mockResolvedValue({ status: "success" });
    await act(async () => {
      expect(await result.current.retry()).toBe(true);
    });
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(wallet.waitForTransactionReceipt).toHaveBeenLastCalledWith({}, { hash: HASH });
  });

  it("says plainly when the RPC keeps turning a step away", async () => {
    const send = vi.fn<() => Promise<Hash>>().mockRejectedValue(refused());
    const { result } = setup();
    await act(async () => {
      await result.current.run([
        { label: "Allow tUSDC", send: async () => HASH },
        { label: "Buy", send, done: async () => false },
      ]);
    });
    // The first try and three more.
    expect(send).toHaveBeenCalledTimes(4);
    expect(result.current.state).toMatchObject({
      status: "error",
      message:
        "Elysium testnet's RPC turned the request away, as it does when it is busy. Try again in a moment.",
    });
  });
});
