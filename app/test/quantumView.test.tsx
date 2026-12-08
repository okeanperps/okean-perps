import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuantumAccountState } from "@/lib/quantumAccount";
import { marginTokenRead, randomAddress, USDC } from "./fixtures";

const WALLET = randomAddress();
const ACCOUNT = randomAddress();
const FACTORY = randomAddress();
const TOKEN = randomAddress();
const MASTER: Hex = `0x${"11".repeat(32)}`;
const PUB_SEED: Hex = `0x${"22".repeat(32)}`;
const ROOT: Hex = `0x${"33".repeat(32)}`;

const chain = vi.hoisted(() => ({
  state: null as QuantumAccountState | null,
  balance: 0n,
}));
const wallet = vi.hoisted(() => ({
  connection: { status: "connected", address: "" as string },
  waitForTransactionReceipt: vi.fn(async (): Promise<unknown> => ({ status: "success", logs: [] })),
}));
const lib = vi.hoisted(() => ({
  treeForAccount: vi.fn(),
  signAndSend: vi.fn(),
  sendAgain: vi.fn(),
  predictAccount: vi.fn(),
  prepareRotation: vi.fn(),
  sendRotation: vi.fn(),
  createQuantumAccount: vi.fn(),
  loadQuantumTree: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/quantum/",
}));
vi.mock("@/hooks/useWallet", () => ({ useConnection: () => wallet.connection }));
vi.mock("@/lib/walletLoader", () => ({
  loadWallet: async () => ({ config: {}, core: wallet }),
}));
vi.mock("@/hooks/useAccount", () => ({ useUsdcAddress: () => ({ data: TOKEN }) }));
vi.mock("@/hooks/useQuantum", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useQuantum")>()),
  useQuantumAccountState: (account: Address | null) =>
    account === null
      ? { isPending: false, isError: false, data: undefined }
      : { isPending: false, isError: false, data: chain.state, refetch: vi.fn() },
  useTokenBalance: (_token: Address | undefined, owner: Address | undefined) => ({
    data: owner?.toLowerCase() === ACCOUNT.toLowerCase() ? chain.balance : 500n * USDC,
  }),
}));
vi.mock("@/lib/client", () => ({
  clientFor: () => ({
    getContractEvents: async () => [{ blockNumber: 5n }],
    getBlock: async () => ({ timestamp: 1_796_730_000n }),
  }),
}));
vi.mock("@/lib/quantumAccount", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quantumAccount")>()),
  readQuantumAccount: async () => chain.state,
  treeForAccount: lib.treeForAccount,
  signAndSend: lib.signAndSend,
  sendAgain: lib.sendAgain,
  predictAccount: lib.predictAccount,
  prepareRotation: lib.prepareRotation,
  sendRotation: lib.sendRotation,
  createQuantumAccount: lib.createQuantumAccount,
}));
vi.mock("@/lib/oqa1/oqa1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/oqa1/oqa1")>()),
  newQuantumMaster: () => MASTER,
}));
vi.mock("@/lib/oqa1/treeCache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/oqa1/treeCache")>()),
  loadQuantumTree: lib.loadQuantumTree,
}));

import { QuantumAccountView, QUANTUM_LINE } from "@/components/QuantumAccountView";
import { useWalletQuantumAccount } from "@/hooks/useQuantum";
import { shortAddress } from "@/lib/format";
import { quantumAccountAbi } from "@/lib/quantumAbi";
import {
  BACKUP_FORMAT,
  backupText,
  rememberAccount,
  rememberAsked,
  setDailyCapCall,
  setEverydayKeyCall,
  setQuantumStores,
  TRANSFER_GAS,
  withdrawalCall,
} from "@/lib/quantumAccount";
import {
  memoryPendingStore,
  pendingKey,
  PendingMessageError,
  QuantumReservationLostError,
  type PendingQuantumMessage,
  type QuantumPendingStore,
} from "@/lib/oqa1/account";
import { memoryTreeCache } from "@/lib/oqa1/treeCache";

const TREE = { root: ROOT, keys: { seed: `0x${"44".repeat(32)}`, pubSeed: PUB_SEED } };

function accountState(overrides: Partial<QuantumAccountState> = {}): QuantumAccountState {
  return {
    nextLeaf: 3,
    root: ROOT,
    pubSeed: PUB_SEED,
    everydayKey: WALLET,
    dailyCap: 1_000n * USDC,
    spentToday: 250n * USDC,
    ...overrides,
  };
}

/** The account's Executed log, as a receipt carries it. */
function executedLog(leaf: number, success: boolean) {
  return {
    address: ACCOUNT,
    topics: encodeEventTopics({
      abi: quantumAccountAbi,
      eventName: "Executed",
      args: { leaf: BigInt(leaf), target: TOKEN },
    }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }], [0n, success]),
  };
}

const STORED: PendingQuantumMessage = {
  chainId: 99801,
  account: ACCOUNT.toLowerCase() as Address,
  root: ROOT,
  leaf: 3,
  ...(() => {
    const call = withdrawalCall(TOKEN, WALLET, 15n * USDC);
    return {
      target: TOKEN.toLowerCase() as Address,
      value: 0n,
      gas: TRANSFER_GAS,
      data: call.data!,
    };
  })(),
  digest: `0x${"66".repeat(32)}`,
  pqSig: "0xbeef",
};

let pending: QuantumPendingStore;

function show() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <QuantumAccountView factory={FACTORY} marketFactory={randomAddress()} />
    </QueryClientProvider>,
  );
}

function withdraw(amount: string) {
  fireEvent.change(
    screen.getByLabelText("Amount (tUSDC)", { selector: "form[aria-label='Withdraw'] input" }),
    { target: { value: amount } },
  );
  fireEvent.change(
    screen.getByLabelText("Master secret", { selector: "form[aria-label='Withdraw'] input" }),
    {
      target: { value: MASTER },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Sign and withdraw" }));
}

beforeEach(() => {
  // The lock the SDK holds across tabs: here every request simply runs.
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: (_name: string, _options: unknown, work: () => unknown) => work() },
  });
  pending = memoryPendingStore();
  setQuantumStores({ pending, trees: memoryTreeCache() });
  marginTokenRead("tUSDC");
  wallet.connection = { status: "connected", address: WALLET };
  wallet.waitForTransactionReceipt.mockReset().mockResolvedValue({ status: "success", logs: [] });
  chain.state = null;
  chain.balance = 0n;
  for (const fn of Object.values(lib)) fn.mockReset();
  lib.treeForAccount.mockResolvedValue(TREE);
  lib.signAndSend.mockResolvedValue("0xhash");
  lib.sendAgain.mockResolvedValue("0xhash");
});

afterEach(() => vi.restoreAllMocks());

describe("the quantum account page", () => {
  it("says what the account does, and asks for a wallet to be its everyday key", () => {
    wallet.connection = { status: "disconnected", address: "" };
    show();
    expect(screen.getByText(QUANTUM_LINE)).toBeTruthy();
    expect(QUANTUM_LINE).toBe(
      "Your margin can only leave this account with a quantum-resistant key.",
    );
    expect(screen.getByText(/It becomes the account’s everyday key/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "How quantum accounts work" }).getAttribute("href"),
    ).toMatch(/^\/docs\/?#quantum-accounts$/);
  });

  it("shows the master secret once, deploys only once it is saved, then drops it", async () => {
    let finish: () => void = () => {};
    lib.loadQuantumTree.mockImplementation(
      async (_keys: unknown, options: { onProgress: (done: number) => void }) => {
        options.onProgress(0.5);
        await new Promise<void>((resolve) => (finish = resolve));
        return TREE;
      },
    );
    lib.predictAccount.mockResolvedValue(ACCOUNT);
    lib.createQuantumAccount.mockResolvedValue({
      hash: "0xhash",
      account: ACCOUNT,
      differences: [],
    });
    const createObjectURL = vi.fn(() => "blob:backup");
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    show();

    fireEvent.change(screen.getByLabelText("Daily limit for the everyday key (tUSDC)"), {
      target: { value: "250" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Make my master secret" }));
    expect(
      (await screen.findByText(/Building your quantum keys/)).textContent?.replace(/\s+/g, " "),
    ).toBe("Building your quantum keys, about 20 seconds, keep this tab open… 50%");
    act(() => finish());
    expect(await screen.findByText(MASTER)).toBeTruthy();
    // This chain's first tree, derived from the master secret, is the one built and kept.
    const [keys] = lib.loadQuantumTree.mock.calls[0]!;
    expect(keys).toMatchObject({ chainId: 99801, rotation: 0 });

    fireEvent.click(screen.getByRole("button", { name: "Download backup file" }));
    expect(click).toHaveBeenCalledOnce();
    const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(JSON.parse(await blob.text())).toMatchObject({
      version: 2,
      master: MASTER,
      account: ACCOUNT,
      everydayKey: WALLET,
      dailyCap: "250000000",
    });

    const deploy = screen.getByRole("button", { name: "Deploy my account" }) as HTMLButtonElement;
    expect(deploy.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I have saved the master secret/));
    // Created as asked: this wallet as everyday key, and the 250 limit.
    chain.state = accountState({ nextLeaf: 0, spentToday: 0n, dailyCap: 250n * USDC });
    fireEvent.click(deploy);
    await waitFor(() => expect(screen.queryByText(MASTER)).toBeNull());
    expect(lib.createQuantumAccount).toHaveBeenCalledWith("elysium-testnet", {
      everydayKey: WALLET,
      tree: expect.objectContaining({ root: ROOT, keys: expect.objectContaining({ rotation: 0 }) }),
      dailyCap: 250n * USDC,
    });
    expect(await screen.findByRole("heading", { name: "Your account" })).toBeTruthy();
    // The address follows from the tree's public seed and root alone.
    expect(lib.predictAccount).toHaveBeenCalledWith(
      expect.anything(),
      FACTORY,
      expect.objectContaining({ root: ROOT }),
    );
  });

  // N10: the address is not shown before the account exists, and an account another
  // transaction created first with other settings is kept, offered only the signed ways back.
  it("shows no address before creation, and keeps an account created first by another", async () => {
    lib.loadQuantumTree.mockResolvedValue(TREE);
    lib.predictAccount.mockResolvedValue(ACCOUNT);
    const other = randomAddress();
    lib.createQuantumAccount.mockResolvedValue({
      hash: "0xhash",
      account: ACCOUNT,
      differences: [{ field: "everydayKey", asked: WALLET, actual: other }],
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Make my master secret" }));
    await screen.findByText(MASTER);
    expect(document.body.textContent).not.toContain(shortAddress(ACCOUNT));
    expect(screen.getByText(/address is shown here once it is created/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/I have saved the master secret/));
    chain.state = accountState({ everydayKey: other, nextLeaf: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Deploy my account" }));
    const alert = await screen.findByText(/Another transaction created this account before yours/);
    expect(alert.textContent).toContain(`the everyday key ${shortAddress(other)}`);
    expect(alert.textContent).toContain("Do not deposit to it or trade from it");
    expect(screen.queryByRole("heading", { name: "Deposit" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Trade" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign and set it as asked" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign and withdraw everything" })).toBeTruthy();
  });

  it("sets an account created with other settings as asked, one key per change", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    rememberAsked(99801, ACCOUNT, { everydayKey: WALLET, dailyCap: 250n * USDC });
    chain.state = accountState({ everydayKey: randomAddress(), nextLeaf: 0 });
    let leaf = 0;
    wallet.waitForTransactionReceipt.mockImplementation(async () => ({
      status: "success",
      logs: [executedLog(leaf++, true)],
    }));
    show();
    expect(screen.getByRole("alert").textContent).toContain(
      "a daily limit of 1,000.00 tUSDC instead of 250.00 tUSDC",
    );
    fireEvent.change(
      screen.getByLabelText("Master secret", {
        selector: "form[aria-label='Set the account as asked'] input",
      }),
      { target: { value: MASTER } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign and set it as asked" }));
    expect(await screen.findByText("The account is set as you asked.")).toBeTruthy();
    expect(lib.signAndSend.mock.calls.map((c) => c[4])).toEqual([
      setEverydayKeyCall(ACCOUNT, WALLET),
      setDailyCapCall(ACCOUNT, 250n * USDC),
    ]);
  });

  it("withdraws everything from an account created with other settings", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    rememberAsked(99801, ACCOUNT, { everydayKey: WALLET, dailyCap: 1_000n * USDC });
    chain.state = accountState({ everydayKey: randomAddress() });
    chain.balance = 75n * USDC;
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(3, true)],
    });
    show();
    fireEvent.change(
      screen.getByLabelText("Master secret", {
        selector: "form[aria-label='Set the account as asked'] input",
      }),
      { target: { value: MASTER } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign and withdraw everything" }));
    expect(
      await screen.findByText("Everything in the account was withdrawn to your wallet."),
    ).toBeTruthy();
    expect(lib.signAndSend).toHaveBeenCalledOnce();
    expect(lib.signAndSend.mock.calls[0]![4]).toEqual(withdrawalCall(TOKEN, WALLET, 75n * USDC));
  });

  it("finds an account created first by another from its backup file, not from its address", async () => {
    chain.state = accountState({ everydayKey: randomAddress() });
    show();
    fireEvent.change(screen.getByLabelText("Account address"), { target: { value: ACCOUNT } });
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "If it was made for this wallet, load its backup file instead.",
    );
    const backup = backupText({
      format: BACKUP_FORMAT,
      version: 2,
      chainId: 99801,
      network: "Elysium testnet",
      factory: FACTORY,
      account: ACCOUNT,
      everydayKey: WALLET,
      dailyCap: (1_000n * USDC).toString(),
      pubSeed: PUB_SEED,
      root: ROOT,
      master: MASTER,
      createdAt: "2026-12-08T00:00:00.000Z",
    });
    const input = document.querySelector<HTMLInputElement>(
      "form[aria-label='Find your account'] input[type=file]",
    )!;
    fireEvent.change(input, {
      target: { files: [new File([backup], "backup.json", { type: "application/json" })] },
    });
    expect(
      await screen.findByRole("heading", { name: "Your account was created with other settings" }),
    ).toBeTruthy();
  });

  it("keeps trading closed until the account is set as asked", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    rememberAsked(99801, ACCOUNT, { everydayKey: WALLET, dailyCap: 250n * USDC });
    chain.state = accountState();
    const client = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useWalletQuantumAccount(WALLET), { wrapper });
    // Read from the chain: its daily limit is not the one asked, so no market is offered through it.
    await waitFor(() =>
      expect(
        client
          .getQueryCache()
          .findAll({ queryKey: ["chain"] })
          .some((q) => q.state.status === "success"),
      ).toBe(true),
    );
    expect(hook.result.current).toBeNull();
    hook.unmount();
    chain.state = accountState({ dailyCap: 250n * USDC });
    const again = renderHook(() => useWalletQuantumAccount(WALLET), { wrapper });
    await waitFor(() => expect(again.result.current).toBe(ACCOUNT));
  });

  it("shows the account's balance, today's limit and the withdrawals left to sign", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    show();
    expect(screen.getByText("40.00 tUSDC")).toBeTruthy();
    expect(screen.getByText("750.00 of 1,000.00 tUSDC")).toBeTruthy();
    expect(screen.getByText("1,020")).toBeTruthy();
  });

  // M6: another device's pending message is invisible here, so the page says so and shows the
  // account's own record of the last key it used.
  it("shows the last key the account used, and asks to sign from one browser at a time", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 3 });
    show();
    expect(await screen.findByText(/^Key 3, 2026-12-08 \d\d:\d\d UTC$/)).toBeTruthy();
    // By every field the master secret is typed in: withdrawing and moving to a new tree.
    const warnings = await screen.findAllByText(/Sign from one browser at a time/);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]!.textContent).toContain("if one is waiting there, finish it there first");
  });

  it("says no key is used yet on a new account", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 0 });
    show();
    expect(screen.getByText("None yet")).toBeTruthy();
  });

  it("signs a withdrawal through the SDK and counts it done when the transfer succeeded", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(3, true)],
    });
    show();
    withdraw("15");
    expect(await screen.findByText("tUSDC withdrawn to your wallet.")).toBeTruthy();
    expect(lib.treeForAccount).toHaveBeenCalledWith(
      "elysium-testnet",
      ACCOUNT,
      MASTER,
      expect.any(Function),
    );
    const [chainId, , account, tree, call] = lib.signAndSend.mock.calls[0]!;
    expect([chainId, account, tree]).toEqual([99801, ACCOUNT, TREE]);
    expect(call).toEqual(withdrawalCall(TOKEN, WALLET, 15n * USDC));
    expect(
      (
        screen.getByLabelText("Master secret", {
          selector: "form[aria-label='Withdraw'] input",
        }) as HTMLInputElement
      ).value,
    ).toBe("");
  });

  // M3: execute lands even when the transfer inside it fails; that is shown as a failure.
  it("shows a withdrawal whose transfer failed inside the account as a failure", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(3, false)],
    });
    show();
    withdraw("15");
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /One-time key 4 was used, but the call inside it failed, so it did nothing/,
    );
    expect(screen.queryByText("tUSDC withdrawn to your wallet.")).toBeNull();
  });

  // H1: another tab has signed a different message for the live key since this page was drawn.
  it("signs nothing new for a key that has already signed, and says what to do", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    lib.signAndSend.mockRejectedValue(new PendingMessageError(STORED));
    show();
    withdraw("1");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "A different signed message is waiting for this account's next key. Send it again from your quantum account page; nothing new was signed.",
    );
  });

  it("signs nothing with a secret that does not make the account's keys", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    lib.treeForAccount.mockRejectedValue(
      new Error("This account's public seed is not one this secret derives for chain 99801."),
    );
    show();
    withdraw("1");
    expect(await screen.findByText(/not one this secret derives/)).toBeTruthy();
    expect(lib.signAndSend).not.toHaveBeenCalled();
    expect(
      (
        screen.getByLabelText("Master secret", {
          selector: "form[aria-label='Withdraw'] input",
        }) as HTMLInputElement
      ).value,
    ).toBe("");
  });

  // M1: a stored message can always land while its key is next, so it is the only way on.
  it("offers only to send the stored message again while its key is next", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 3 });
    await pending.add(pendingKey(99801, ACCOUNT, ROOT, 3), STORED);
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(3, true)],
    });
    show();

    const note = await screen.findByText(/A signed message has not landed yet/);
    expect(note.textContent).toContain("Withdraw 15.00 tUSDC to");
    expect(note.textContent).toContain("with one-time key 4");
    expect(screen.queryByLabelText("Master secret")).toBeNull();
    expect(screen.queryByRole("button", { name: /discard/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/discard|burn/i);

    fireEvent.click(screen.getByRole("button", { name: "Send it again" }));
    expect(await screen.findByText("Sent and done.")).toBeTruthy();
    expect(lib.sendAgain).toHaveBeenCalledWith(99801, expect.anything(), ACCOUNT);
  });

  // N8: a page that closed after reserving the key and before signing leaves the call reserved.
  it("finishes a started, unsigned message with the master secret, and offers nothing else", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 3 });
    const reserved = { ...STORED, digest: undefined, pqSig: undefined };
    await pending.add(pendingKey(99801, ACCOUNT, ROOT, 3), reserved);
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(3, true)],
    });
    show();
    const note = await screen.findByText(/A message was started and not signed/);
    expect(note.textContent).toContain("Withdraw 15.00 tUSDC to");
    expect(note.textContent).toContain("for one-time key 4");
    expect(screen.queryByRole("button", { name: "Send it again" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Withdraw" })).toBeNull();
    fireEvent.change(
      screen.getByLabelText("Master secret", {
        selector: "form[aria-label='Finish the started message'] input",
      }),
      { target: { value: MASTER } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign and send it" }));
    expect(await screen.findByText("Signed, sent and done.")).toBeTruthy();
    expect(lib.signAndSend).toHaveBeenCalledOnce();
    expect(lib.signAndSend.mock.calls[0]![4]).toEqual({
      target: STORED.target,
      value: 0n,
      data: STORED.data,
      gas: TRANSFER_GAS,
    });
  });

  it("says a key kept for an unsigned message is to be finished, not sent again", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    const reserved = { ...STORED, digest: undefined, pqSig: undefined };
    lib.signAndSend.mockRejectedValue(new PendingMessageError(reserved));
    show();
    withdraw("1");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "This account's next key is kept for another message that was started and not signed. Finish it from your quantum account page; nothing new was signed.",
    );
  });

  it("says a signature dropped for a changed reservation was not sent, and what to do", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    chain.balance = 40n * USDC;
    lib.signAndSend.mockRejectedValue(new QuantumReservationLostError(3, STORED));
    show();
    withdraw("1");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Another tab or device finished this key's message while you were signing, so yours was not sent. Send the waiting message from your quantum account page.",
    );
  });

  it("signs nothing where the browser cannot lock its tabs", () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    show();
    expect(screen.getByText(/cannot keep two of its tabs from signing at once/)).toBeTruthy();
    expect(screen.queryByLabelText("Master secret")).toBeNull();
  });

  it("keeps the last key for a new tree, and offers only that", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 1023 });
    show();
    expect(screen.getByText(/Every key but the last has been used/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Withdraw" })).toBeNull();
    // The last key can still move the account to a new tree.
    expect(screen.getByRole("form", { name: "Move to a new key tree" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Move to a new key tree" })).toBeTruthy();
  });

  it("will not use an account whose everyday key is another wallet", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ everydayKey: randomAddress() });
    show();
    expect(screen.getByRole("alert").textContent).toMatch(/has another everyday key/);
    expect(screen.queryByRole("heading", { name: "Your account" })).toBeNull();
  });

  it("is only a notice where the contracts are not deployed", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <QuantumAccountView factory={null} marketFactory={randomAddress()} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Quantum accounts open on Elysium testnet once/)).toBeTruthy();
  });

  // N7: the user holds a master secret, and the page calls it that.
  it("calls the secret the master secret wherever it is asked for", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState();
    show();
    expect(screen.getAllByLabelText("Master secret")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/secret seed/i);
  });

  // N6: moving to a new key tree, offered well before the last key.
  it("offers a move to a new key tree at any time, warning from key 900", () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 899 });
    const { unmount } = show();
    expect(screen.getByRole("form", { name: "Move to a new key tree" })).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
    unmount();
    chain.state = accountState({ nextLeaf: 900 });
    show();
    const notes = screen.getAllByRole("note");
    expect(notes).toHaveLength(2);
    expect(notes[0]!.textContent).toBe(
      "Only 123 one-time keys are left before the last, which can only move the account to a new key tree. Move to a new tree soon, below.",
    );
  });

  it("moves to the next tree from the master secret, through the SDK", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 950 });
    const rotation = { master: MASTER, tree: TREE, next: TREE, rotation: 1 };
    lib.prepareRotation.mockResolvedValue(rotation);
    lib.sendRotation.mockResolvedValue("0xhash");
    wallet.waitForTransactionReceipt.mockResolvedValue({
      status: "success",
      logs: [executedLog(950, true)],
    });
    show();
    const form = "form[aria-label='Move to a new key tree'] input";
    fireEvent.change(screen.getByLabelText("Master secret", { selector: form }), {
      target: { value: MASTER },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign and move to a new tree" }));
    expect(await screen.findByText("The account has moved to a new key tree.")).toBeTruthy();
    expect(lib.prepareRotation).toHaveBeenCalledWith(
      "elysium-testnet",
      ACCOUNT,
      MASTER,
      expect.any(Function),
    );
    expect(lib.sendRotation).toHaveBeenCalledWith("elysium-testnet", ACCOUNT, rotation);
    expect(
      (screen.getByLabelText("Master secret", { selector: form }) as HTMLInputElement).value,
    ).toBe("");
  });

  it("waits for a stored message before moving to a new tree", async () => {
    rememberAccount(99801, WALLET, ACCOUNT);
    chain.state = accountState({ nextLeaf: 3 });
    await pending.add(pendingKey(99801, ACCOUNT, ROOT, 3), STORED);
    show();
    expect(
      await screen.findByText("A signed message is waiting above: finish it first."),
    ).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Move to a new key tree" })).toBeNull();
  });
});
