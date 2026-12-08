import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const wallet = vi.hoisted(() => ({
  simulateContract: vi.fn(async (_config: unknown, request: unknown) => ({ request })),
  estimateGas: vi.fn(async () => 400_000n),
  writeContract: vi.fn(async (_config: unknown, _request: unknown) => "0xhash"),
  // The viem wallet client the SDK's helpers send from.
  client: {
    chain: { id: 99801 },
    account: { address: "0x00000000000000000000000000000000000000ee", type: "json-rpc" },
    writeContract: vi.fn(async (_request: unknown) => "0xsent"),
  },
}));
// The test network's quantum account factory, and its chain as the SDK's helpers read it.
const fakeChain = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/client", () => ({ clientFor: () => fakeChain.client }));
vi.mock("@/lib/contracts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/contracts")>();
  return {
    ...actual,
    deploymentsByNetwork: {
      ...actual.deploymentsByNetwork,
      "elysium-testnet": {
        deployBlock: 1,
        contracts: { QuantumAccountFactory: "0x00000000000000000000000000000000000000fa" },
      },
    },
  };
});
vi.mock("@/lib/walletLoader", () => ({
  loadWallet: async () => ({
    config: {},
    core: { ...wallet, getWalletClient: async () => wallet.client },
  }),
}));

import { perpMarketAbi } from "@/generated/abis";
import { parseDeployments } from "@/lib/deployments";
import * as quantum from "@/lib/quantumAccount";
import {
  allowMarketCall,
  createQuantumAccount,
  predictAccount,
  prepareRotation,
  quantumStores,
  sendRotation,
  backupFileName,
  backupText,
  BACKUP_FORMAT,
  checkExecuted,
  describeMessage,
  leftToday,
  masterFrom,
  parseBackup,
  readPendingMessage,
  rememberAccount,
  rememberedAccount,
  ROTATE_LEAF,
  sendAgain,
  askedSettings,
  rememberAsked,
  setDailyCapCall,
  setEverydayKeyCall,
  SETTINGS_GAS,
  settingsDifferences,
  setQuantumStores,
  setTradingThrough,
  signAndSend,
  TRANSFER_GAS,
  withdrawalCall,
  type QuantumBackup,
} from "@/lib/quantumAccount";
import { quantumAccountAbi } from "@/lib/quantumAbi";
import {
  memoryPendingStore,
  pendingKey,
  PendingMessageError,
  QuantumReservationLostError,
  ROTATE_GAS,
} from "@/lib/oqa1/account";
import { buildQuantumTree, quantumKeysFor, type QuantumTree } from "@/lib/oqa1/oqa1";
import { memoryTreeCache, serializePublicTree, treeCacheKey } from "@/lib/oqa1/treeCache";
import { approveUsdc, depositMargin, openTrade } from "@/lib/tx";
import { marginTokenRead, randomAddress } from "./fixtures";
import vectors from "./fixtures/oqa1-vectors.json";

const ROOT: Hex = `0x${"ab".repeat(32)}`;
const account = randomAddress();

beforeEach(() => localStorage.clear());

// A real rev 2 tree, the shared vectors' own, signing for a stand-in account read from `chain`.
describe("signing through the SDK's helpers", () => {
  let tree: QuantumTree;
  let master: Hex;
  const chain = { nextLeaf: 7, root: "" as Hex, pubSeed: "" as Hex };
  const simulated: Record<string, unknown>[] = [];
  let innerCallFails = false;
  const client = {
    getChainId: async () => 99801,
    getBlockNumber: async () => 100n,
    getBlock: async () => ({ gasLimit: 30_000_000n, timestamp: 1n }),
    getLogs: async () => [],
    readContract: async ({ functionName }: { functionName: string }) =>
      functionName === "nextLeaf"
        ? BigInt(chain.nextLeaf)
        : functionName === "MAX_CALL_GAS"
          ? 10_000_000n
          : functionName === "predictAddress"
            ? account
            : functionName === "hadRoot" || functionName === "hadPubSeed"
              ? false
              : chain[functionName as "root"],
    // rev 4: the inner call alone is run from the account before anything is signed.
    call: async (request: Record<string, unknown>) => {
      simulated.push(request);
      if (innerCallFails) throw new Error("execution reverted");
      return { data: "0x" };
    },
  } as never;
  const locks: string[] = [];

  beforeAll(() => {
    master = keccak256(stringToHex(vectors.masterLabel));
    tree = buildQuantumTree(quantumKeysFor(master, 99801, 0));
  }, 240_000);

  beforeEach(() => {
    fakeChain.client = client;
    simulated.length = 0;
    innerCallFails = false;
    chain.nextLeaf = 7;
    chain.root = tree.root;
    chain.pubSeed = tree.keys.pubSeed;
    setQuantumStores({ pending: memoryPendingStore(), trees: memoryTreeCache() });
    wallet.client.writeContract.mockClear();
    locks.length = 0;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (name: string, _options: unknown, work: () => unknown) => {
          locks.push(name);
          return work();
        },
      },
    });
  });
  afterEach(() => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  });

  const sentArgs = () =>
    (wallet.client.writeContract.mock.lastCall as unknown as [{ args: unknown[] }])[0].args;

  // H1: a key with a stored message never signs a different one.
  it("stores before sending, and refuses a different call for a key that has signed", async () => {
    const token = randomAddress();
    const to = randomAddress();
    await signAndSend(99801, client, account, tree, withdrawalCall(token, to, 5n));
    const stored = await readPendingMessage(99801, account, chain);
    expect(stored).toMatchObject({ leaf: 7, root: tree.root.toLowerCase() });
    // The inner call alone was run from the account first: no signature left the page before
    // it was stored.
    expect(simulated).toHaveLength(1);
    expect(simulated[0]).toMatchObject({ account, to: token, data: stored!.data });
    expect(
      JSON.stringify(simulated[0], (_k, v) => (typeof v === "bigint" ? `${v}` : v)),
    ).not.toContain(stored!.pqSig!.slice(-64));
    expect(sentArgs()).toEqual([
      token.toLowerCase(),
      0n,
      stored!.data,
      TRANSFER_GAS,
      stored!.pqSig,
    ]);

    await expect(
      signAndSend(99801, client, account, tree, withdrawalCall(token, to, 6n)),
    ).rejects.toBeInstanceOf(PendingMessageError);
    expect(await readPendingMessage(99801, account, chain)).toEqual(stored);

    // The same call again goes exactly as stored, never signed anew.
    await signAndSend(99801, client, account, tree, withdrawalCall(token, to, 5n));
    expect(sentArgs()[4]).toBe(stored!.pqSig);
  });

  // L3: one root has one spelling, whatever case the chain or the caller uses.
  it("finds the stored message whatever case the root is read in", async () => {
    await signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 1n));
    chain.root = `0x${tree.root.slice(2).toUpperCase()}` as Hex;
    await expect(
      signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 2n)),
    ).rejects.toBeInstanceOf(PendingMessageError);
    expect(await readPendingMessage(99801, account, chain)).not.toBeNull();
  });

  it("holds the SDK's lock for the account while signing and while sending again", async () => {
    await signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 1n));
    await sendAgain(99801, client, account);
    expect(locks).toEqual([
      `oqa1-account:99801:${account.toLowerCase()}`,
      `oqa1-account:99801:${account.toLowerCase()}`,
    ]);
  });

  // M1: a stored message is never discarded; it is sent again until it lands.
  it("sends the stored message again, and has nothing to discard it with", async () => {
    await expect(sendAgain(99801, client, account)).rejects.toThrow(/No signed message/);
    await signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 1n));
    const stored = await readPendingMessage(99801, account, chain);
    await sendAgain(99801, client, account);
    expect(sentArgs()[4]).toBe(stored!.pqSig);
    expect(Object.keys(quantum).filter((name) => /discard|burn/i.test(name))).toEqual([]);
    // Once the key has been used, the next one has nothing waiting.
    chain.nextLeaf = 8;
    expect(await readPendingMessage(99801, account, chain)).toBeNull();
  });

  // N8: the leaf is reserved before anything is signed, and a failed check signs nothing.
  it("signs nothing when the inner call would fail, and frees the key", async () => {
    innerCallFails = true;
    const pending = quantumStores().pending;
    await expect(
      signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 1n)),
    ).rejects.toThrow(/nothing was signed/);
    expect(await readPendingMessage(99801, account, chain)).toBeNull();
    expect(wallet.client.writeContract).not.toHaveBeenCalled();
    expect(await pending.get(pendingKey(99801, account, tree.root, 7))).toBeUndefined();
  });

  it("finishes a call reserved and not signed, and nothing else, with that key", async () => {
    const call = withdrawalCall(randomAddress(), account, 3n);
    const key = pendingKey(99801, account, tree.root, 7);
    // As left by a page that closed after reserving the key and before signing.
    await quantumStores().pending.add(key, {
      chainId: 99801,
      account: account.toLowerCase() as Address,
      root: tree.root.toLowerCase() as Hex,
      leaf: 7,
      target: call.target.toLowerCase() as Address,
      value: 0n,
      gas: call.gas,
      data: call.data!.toLowerCase() as Hex,
    });
    await expect(sendAgain(99801, client, account)).rejects.toBeInstanceOf(PendingMessageError);
    await expect(
      signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 4n)),
    ).rejects.toBeInstanceOf(PendingMessageError);
    expect(wallet.client.writeContract).not.toHaveBeenCalled();
    await signAndSend(99801, client, account, tree, call);
    const stored = await readPendingMessage(99801, account, chain);
    expect(stored?.pqSig).toMatch(/^0x/);
    expect(sentArgs()[4]).toBe(stored!.pqSig);
  });

  // N11: the signature goes only into the reservation it was signed for.
  it("sends nothing when the key's reservation changed while it was signed", async () => {
    const store = memoryPendingStore();
    // Another writer moves on between the reservation and the signature: the write is refused.
    const moved = { ...store, replace: async () => false };
    setQuantumStores({ pending: moved, trees: memoryTreeCache() });
    await expect(
      signAndSend(99801, client, account, tree, withdrawalCall(randomAddress(), account, 1n)),
    ).rejects.toBeInstanceOf(QuantumReservationLostError);
    expect(wallet.client.writeContract).not.toHaveBeenCalled();
  });

  // N6: the move to a new key tree, through the SDK's rotateQuantumAccount.
  it("moves to the next tree the master secret derives, signed with the current one", async () => {
    // This browser already keeps the current tree; the next one is built (about 20 seconds).
    await quantumStores().trees.set(treeCacheKey(tree.keys.pubSeed), serializePublicTree(tree));
    const progress: number[] = [];
    const rotation = await prepareRotation("elysium-testnet", account, master, (done) =>
      progress.push(done),
    );
    const next = quantumKeysFor(master, 99801, 1);
    expect(rotation.rotation).toBe(1);
    expect(rotation.next.keys.pubSeed).toBe(next.pubSeed);
    expect(rotation.next.root).not.toBe(tree.root);
    expect(progress.at(-1)).toBe(1);

    await sendRotation("elysium-testnet", account, rotation);
    const [target, value, data, gas] = sentArgs() as [Address, bigint, Hex, bigint];
    expect([target, value, gas]).toEqual([account.toLowerCase(), 0n, ROTATE_GAS]);
    expect(decodeFunctionData({ abi: rotateAbi, data })).toEqual({
      functionName: "rotate",
      args: [next.pubSeed.toLowerCase(), rotation.next.root.toLowerCase()],
    });
    // Stored like any signed message, under the account's lock.
    expect(await readPendingMessage(99801, account, chain)).toMatchObject({
      leaf: 7,
      gas: ROTATE_GAS,
    });
    expect(locks).toEqual([`oqa1-account:99801:${account.toLowerCase()}`]);
  }, 240_000);

  it("refuses to move with a master secret that is not the account's", async () => {
    await expect(
      prepareRotation("elysium-testnet", account, `0x${"99".repeat(32)}`),
    ).rejects.toThrow(/not one this secret derives/);
  });

  it("signs allowMarket on the account itself, with its own inner gas", async () => {
    const market = randomAddress();
    const call = allowMarketCall(account, market);
    expect(call.target).toBe(account);
    expect(decodeFunctionData({ abi: quantumAccountAbi, data: call.data! })).toEqual({
      functionName: "allowMarket",
      args: [market],
    });
    await signAndSend(99801, client, account, tree, call);
    const stored = await readPendingMessage(99801, account, chain);
    expect(describeMessage(stored!, "tUSDC", String)).toBe(
      `Allow market ${market.slice(0, 6)}…${market.slice(-4)}`,
    );
  });
});

const rotateAbi = [
  {
    type: "function",
    name: "rotate",
    stateMutability: "nonpayable",
    inputs: [
      { name: "newPubSeed", type: "bytes32" },
      { name: "newRoot", type: "bytes32" },
    ],
    outputs: [],
  },
] as const;

// rev 3: one account per key tree.
describe("the account a key tree gets", () => {
  it("is asked of the factory by the tree's public seed and root alone", async () => {
    const readContract = vi.fn(async () => account);
    const tree = { root: ROOT, keys: { seed: ROOT, pubSeed: `0x${"22".repeat(32)}` as Hex } };
    const factory = randomAddress();
    expect(await predictAccount({ readContract } as never, factory, tree)).toBe(account);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: factory,
        functionName: "predictAddress",
        args: [tree.keys.pubSeed, ROOT],
      }),
    );
  });

  // N10: the page keeps what was asked and offers the way back, so it takes the account as it is.
  it("is created through the SDK, which reports another everyday key or limit", async () => {
    const other = randomAddress();
    const master = `0x${"5e".repeat(32)}` as Hex;
    const keys = quantumKeysFor(master, 99801, 0);
    fakeChain.client = {
      readContract: async ({ functionName }: { functionName: string }) =>
        functionName === "predictAddress" ? account : functionName === "everydayKey" ? other : 100n,
      waitForTransactionReceipt: async () => ({ status: "success", blockNumber: 5n }),
    };
    const created = await createQuantumAccount("elysium-testnet", {
      everydayKey: wallet.client.account.address as Address,
      tree: { root: ROOT, keys },
      dailyCap: 100n,
    });
    expect(created.account).toBe(account);
    expect(created.differences).toEqual([
      { field: "everydayKey", asked: wallet.client.account.address, actual: other },
    ]);
    const [request] = wallet.client.writeContract.mock.lastCall as unknown as [
      { address: Address; functionName: string },
    ];
    expect(request).toMatchObject({
      address: "0x00000000000000000000000000000000000000fa",
      functionName: "createAccount",
    });
  });
});

// M3: execute succeeds even when the call inside it fails; its log says which.
describe("what a landed signed call did", () => {
  function executedLog(leaf: number, success: boolean, address: Address = account) {
    return {
      address,
      topics: encodeEventTopics({
        abi: quantumAccountAbi,
        eventName: "Executed",
        args: { leaf: BigInt(leaf), target: randomAddress() },
      }),
      data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }], [0n, success]),
    };
  }

  it("is done only when the account logs the call inside as a success", () => {
    expect(() => checkExecuted(account, { logs: [executedLog(5, true)] } as never)).not.toThrow();
  });

  it("is a failure when the call inside failed, even though the key was used", () => {
    expect(() => checkExecuted(account, { logs: [executedLog(5, false)] } as never)).toThrow(
      /One-time key 6 was used, but the call inside it failed, so it did nothing/,
    );
  });

  it("is not counted as done without the account's own log", () => {
    expect(() => checkExecuted(account, { logs: [] } as never)).toThrow(/did not report/);
    expect(() =>
      checkExecuted(account, { logs: [executedLog(5, true, randomAddress())] } as never),
    ).toThrow(/did not report/);
  });
});

describe("the account's other public values", () => {
  it("remembers the account per chain and everyday key", () => {
    const key = randomAddress();
    rememberAccount(46630, key, account);
    expect(rememberedAccount(46630, key)).toBe(account);
    expect(rememberedAccount(99801, key)).toBeNull();
    expect(rememberedAccount(46630, randomAddress())).toBeNull();
  });

  it("reads what is left of today's limit, never below zero", () => {
    expect(leftToday({ dailyCap: 1000n, spentToday: 250n })).toBe(750n);
    expect(leftToday({ dailyCap: 1000n, spentToday: 1200n })).toBe(0n);
  });

  it("keeps the last one-time key for moving to a new tree", () => {
    expect(ROTATE_LEAF).toBe(1023);
  });

  it("signs a withdrawal as the margin token's transfer to the wallet, with its inner gas", () => {
    const token = randomAddress();
    const to = randomAddress();
    const call = withdrawalCall(token, to, 5_000_000n);
    expect(call).toMatchObject({ target: token, value: 0n, gas: TRANSFER_GAS });
    expect(decodeFunctionData({ abi: erc20Abi, data: call.data! })).toEqual({
      functionName: "transfer",
      args: [to, 5_000_000n],
    });
    expect(describeMessage({ account, target: token, data: call.data! }, "tUSDC", String)).toBe(
      `Withdraw 5000000 tUSDC to ${to.slice(0, 6)}…${to.slice(-4)}`,
    );
  });

  // N10: whoever creates the tree's account first sets its everyday key and daily limit.
  it("keeps what the account was asked to be made with, per chain and account", () => {
    const wallet = randomAddress();
    expect(askedSettings(46630, account)).toBeNull();
    rememberAsked(46630, account, { everydayKey: wallet, dailyCap: 250n });
    expect(askedSettings(46630, account)).toEqual({ everydayKey: wallet, dailyCap: 250n });
    expect(askedSettings(99801, account)).toBeNull();
    localStorage.setItem(`okean.quantum.asked.46630.${account.toLowerCase()}`, '{"dailyCap":1}');
    expect(askedSettings(46630, account)).toBeNull();
  });

  it("finds where the account differs from what this wallet asked for", () => {
    const wallet = randomAddress();
    const other = randomAddress();
    const asked = { everydayKey: wallet, dailyCap: 250n };
    expect(settingsDifferences(asked, { everydayKey: wallet, dailyCap: 250n }, wallet)).toEqual([]);
    expect(settingsDifferences(asked, { everydayKey: other, dailyCap: 900n }, wallet)).toEqual([
      "everydayKey",
      "dailyCap",
    ]);
    expect(settingsDifferences(asked, { everydayKey: wallet, dailyCap: 900n }, wallet)).toEqual([
      "dailyCap",
    ]);
    // Asked for another wallet, or nothing asked here: nothing to set back.
    expect(settingsDifferences(asked, { everydayKey: other, dailyCap: 900n }, other)).toEqual([]);
    expect(settingsDifferences(null, { everydayKey: other, dailyCap: 900n }, wallet)).toEqual([]);
  });

  it("signs the account's settings as calls on the account itself, and says what they do", () => {
    const wallet = randomAddress();
    const key = setEverydayKeyCall(account, wallet);
    expect(key).toMatchObject({ target: account, value: 0n, gas: SETTINGS_GAS });
    expect(decodeFunctionData({ abi: quantumAccountAbi, data: key.data! })).toEqual({
      functionName: "setEverydayKey",
      args: [wallet],
    });
    expect(describeMessage({ account, target: account, data: key.data! }, "tUSDC", String)).toBe(
      `Make ${wallet.slice(0, 6)}…${wallet.slice(-4)} the everyday key`,
    );
    const cap = setDailyCapCall(account, 250n);
    expect(decodeFunctionData({ abi: quantumAccountAbi, data: cap.data! })).toEqual({
      functionName: "setDailyCap",
      args: [250n],
    });
    expect(describeMessage({ account, target: account, data: cap.data! }, "tUSDC", String)).toBe(
      "Set the daily limit to 250 tUSDC",
    );
  });
});

describe("the backup file", () => {
  const backup: QuantumBackup = {
    format: BACKUP_FORMAT,
    version: 2,
    chainId: 46630,
    network: "Robinhood Chain Testnet",
    factory: randomAddress(),
    account,
    everydayKey: randomAddress(),
    dailyCap: "1000000000",
    pubSeed: `0x${"22".repeat(32)}`,
    root: ROOT,
    master: `0x${"11".repeat(32)}`,
    createdAt: "2026-12-08T10:00:00.000Z",
  };

  it("reads back what it wrote, and is named by chain and account with no date", () => {
    expect(parseBackup(backupText(backup))).toEqual(backup);
    expect(backupFileName(backup)).toBe(
      `okean-quantum-account-46630-${account.slice(2, 10).toLowerCase()}.json`,
    );
  });

  it("refuses anything else, including a first-version backup", () => {
    expect(() => parseBackup("not json")).toThrow(/not a quantum account backup/);
    expect(() => parseBackup(JSON.stringify({ ...backup, master: "0x12" }))).toThrow(
      /not a quantum account backup/,
    );
    expect(() => parseBackup(JSON.stringify({ ...backup, version: 1 }))).toThrow(
      /not a quantum account backup/,
    );
  });

  it("gives the master secret from the file, or as typed with or without 0x", () => {
    expect(masterFrom(backupText(backup))).toBe(backup.master);
    expect(masterFrom(`  ${"AB".repeat(32)} `)).toBe(`0x${"ab".repeat(32)}`);
    expect(() => masterFrom("0x1234")).toThrow(/64 hexadecimal digits/);
  });
});

describe("the deployments file", () => {
  const testnet = {
    chainId: 46630,
    deployBlock: 1,
    contracts: {
      MarketFactory: randomAddress(),
      MarketDeployer: randomAddress(),
      TestUSDG: randomAddress(),
      TestTokenLauncher: randomAddress(),
      QuantumAccountFactory: randomAddress(),
    },
    external: {
      UniswapV3Factory: randomAddress(),
      UniswapV3SwapRouter: randomAddress(),
      WrappedETH: randomAddress(),
    },
  };

  it("takes a quantum account factory on a test network", () => {
    expect(parseDeployments(testnet, "robinhood-demo").contracts.QuantumAccountFactory).toBe(
      testnet.contracts.QuantumAccountFactory,
    );
  });

  it("refuses one on a main network", () => {
    const mainnet = {
      chainId: 4663,
      deployBlock: 1,
      contracts: {
        MarketFactory: randomAddress(),
        MarketDeployer: randomAddress(),
        QuantumAccountFactory: randomAddress(),
      },
      external: { UniswapV3Factory: randomAddress() },
    };
    expect(() => parseDeployments(mainnet, "robinhood")).toThrow(/testnets only/);
  });
});

describe("market writes through the account", () => {
  const market = randomAddress();
  const through: Address = randomAddress();

  beforeEach(() => {
    marginTokenRead("tUSDC");
    wallet.simulateContract.mockClear();
  });
  afterEach(() => setTradingThrough(null));

  it("go from the wallet itself while no account is chosen", async () => {
    await depositMargin(market, 10n);
    const [, request] = wallet.simulateContract.mock.lastCall as [unknown, Record<string, unknown>];
    expect(request).toMatchObject({ address: market, functionName: "depositMargin", args: [10n] });
  });

  it("go through everyday(target, data) once one is, the call unchanged inside", async () => {
    setTradingThrough(through);
    await openTrade(market, -5n, 7n);
    let [, request] = wallet.simulateContract.mock.lastCall as [unknown, Record<string, unknown>];
    expect(request).toMatchObject({ address: through, functionName: "everyday" });
    let [target, data] = request.args as [Address, Hex];
    expect(target).toBe(market);
    expect(decodeFunctionData({ abi: perpMarketAbi, data })).toEqual({
      functionName: "trade",
      args: [-5n, 7n],
    });
    // Sent with a quarter more gas than estimated: the market call inside gets only 63/64 of it.
    const [, sent] = wallet.writeContract.mock.lastCall as unknown as [unknown, { gas: bigint }];
    expect(sent.gas).toBe(500_000n);

    const usdc = randomAddress();
    await approveUsdc(usdc, market, 3n);
    [, request] = wallet.simulateContract.mock.lastCall as [unknown, Record<string, unknown>];
    [target, data] = request.args as [Address, Hex];
    expect(target).toBe(usdc);
    expect(decodeFunctionData({ abi: erc20Abi, data })).toEqual({
      functionName: "approve",
      args: [market, 3n],
    });
  });
});
