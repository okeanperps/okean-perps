/**
 * Quantum accounts on the demo networks: a contract account per visitor that trades on Okean
 * markets with the visitor's own wallet (its everyday key) and lets margin leave only with a
 * hash-based signature from a master secret made in the browser (OQA1 rev 3, signed by the SDK's
 * helpers in ./oqa1).
 *
 * Nothing secret is kept: the master secret is shown once when the account is made and typed or
 * loaded back in to sign. What this browser keeps is public: the account's address, each key
 * tree's public part, and each signed message until it lands, because a one-time key must never
 * sign two different messages. The SDK's helpers hold a lock across this browser's tabs while
 * they read the next key, sign, store and send.
 */
import {
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { z } from "zod";
import { clientFor } from "./client";
import { deploymentsByNetwork } from "./contracts";
import { NETWORKS, type NetworkKey } from "./network";
import {
  adoptQuantumAccount,
  createQuantumAccount as createAccountWith,
  executeQuantum,
  indexedDbPendingStore,
  pendingKey,
  predictQuantumAccount,
  resendPending,
  rotateQuantumAccount,
  type CreatedQuantumAccount,
  type PendingQuantumMessage,
  type QuantumCall,
  type QuantumPendingStore,
} from "./oqa1/account";
import { OQA1_LEAVES, quantumKeysFor, type QuantumTree } from "./oqa1/oqa1";
import { indexedDbTreeCache, loadQuantumTree, type QuantumTreeCache } from "./oqa1/treeCache";
import { quantumAccountAbi } from "./quantumAbi";
import { loadWallet } from "./walletLoader";

// The account's settings calls, as the SDK signs them: setEverydayKey and setDailyCap.
export { setDailyCapCall, setEverydayKeyCall, SETTINGS_GAS } from "./oqa1/account";

/**
 * The last one-time key is kept for moving the account to a new key tree, so it never signs a
 * withdrawal.
 */
export const ROTATE_LEAF = OQA1_LEAVES - 1;

/** From this key on, the page warns that the account should move to a new key tree. */
export const ROTATE_WARN_LEAF = 900;

/** Inner gas a withdrawal signs for the margin token's transfer. */
export const TRANSFER_GAS = 100_000n;
/** Inner gas signed for allowMarket, which asks the market factory about the market. */
export const ALLOW_MARKET_GAS = 150_000n;

/** `key`'s quantum account factory: on a test network with one deployed, else null. */
export function quantumFactoryFor(key: NetworkKey): Address | null {
  if (!NETWORKS[key].IS_TESTNET) return null;
  return deploymentsByNetwork[key]?.contracts.QuantumAccountFactory ?? null;
}

export interface QuantumAccountState {
  nextLeaf: number;
  /** Lowercase. */
  root: Hex;
  /** Lowercase. */
  pubSeed: Hex;
  everydayKey: Address;
  dailyCap: bigint;
  spentToday: bigint;
}

/** The account's keys and limits, read at one block. Null when no account is deployed there. */
export async function readQuantumAccount(
  client: PublicClient,
  account: Address,
): Promise<QuantumAccountState | null> {
  const code = await client.getCode({ address: account });
  if (code === undefined || code === "0x") return null;
  const contract = { address: account, abi: quantumAccountAbi } as const;
  const block = await client.getBlockNumber();
  const [nextLeaf, root, pubSeed, everydayKey, dailyCap, spentToday] = await Promise.all([
    client.readContract({ ...contract, functionName: "nextLeaf", blockNumber: block }),
    client.readContract({ ...contract, functionName: "root", blockNumber: block }),
    client.readContract({ ...contract, functionName: "pubSeed", blockNumber: block }),
    client.readContract({ ...contract, functionName: "everydayKey", blockNumber: block }),
    client.readContract({ ...contract, functionName: "dailyCap", blockNumber: block }),
    client.readContract({ ...contract, functionName: "spentToday", blockNumber: block }),
  ]);
  return {
    nextLeaf: Number(nextLeaf),
    root: root.toLowerCase() as Hex,
    pubSeed: pubSeed.toLowerCase() as Hex,
    everydayKey,
    dailyCap,
    spentToday,
  };
}

/** Whether `account` lets its everyday key trade `market`. */
export function readMarketAllowed(
  client: PublicClient,
  account: Address,
  market: Address,
): Promise<boolean> {
  return client.readContract({
    address: account,
    abi: quantumAccountAbi,
    functionName: "isMarketAllowed",
    args: [market],
  });
}

/** The account's last used one-time key: its number, and when it was used if the log says. */
export interface LastUse {
  leaf: number;
  /** Unix seconds, UTC; null when the chain's logs could not be read. */
  at: bigint | null;
}

/**
 * The key used last before `nextLeaf`, with the time from its `Executed` log, searched from
 * `fromBlock`. Null before any key is used. Without the log the time is left out.
 */
export async function readLastUse(
  client: PublicClient,
  account: Address,
  nextLeaf: number,
  fromBlock: bigint,
): Promise<LastUse | null> {
  if (nextLeaf === 0) return null;
  const leaf = nextLeaf - 1;
  try {
    const logs = await client.getContractEvents({
      address: account,
      abi: quantumAccountAbi,
      eventName: "Executed",
      args: { leaf: BigInt(leaf) },
      fromBlock,
    });
    const log = logs.at(-1);
    if (!log?.blockNumber) return { leaf, at: null };
    const block = await client.getBlock({ blockNumber: log.blockNumber });
    return { leaf, at: block.timestamp };
  } catch {
    return { leaf, at: null };
  }
}

/** What the everyday key may still deposit today, under the account's daily limit. */
export function leftToday(state: Pick<QuantumAccountState, "dailyCap" | "spentToday">): bigint {
  return state.spentToday >= state.dailyCap ? 0n : state.dailyCap - state.spentToday;
}

// ---------------------------------------------------------------------------------------------
// What this browser keeps: public values only.

const ACCOUNT_KEY = "okean.quantum.account";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const accountKey = (chainId: number, everydayKey: Address) =>
  `${ACCOUNT_KEY}.${chainId}.${everydayKey.toLowerCase()}`;

/** The account this browser last used with `everydayKey` on chain `chainId`, or null. */
export function rememberedAccount(chainId: number, everydayKey: Address): Address | null {
  const value = read(accountKey(chainId, everydayKey));
  return value !== null && isAddress(value, { strict: false }) ? getAddress(value) : null;
}

export function rememberAccount(chainId: number, everydayKey: Address, account: Address) {
  try {
    localStorage.setItem(accountKey(chainId, everydayKey), account);
  } catch {
    // Storage blocked: the account is found again from its backup file or its address.
  }
  notify();
}

export function forgetAccount(chainId: number, everydayKey: Address) {
  try {
    localStorage.removeItem(accountKey(chainId, everydayKey));
  } catch {
    // Nothing kept.
  }
  notify();
}

/**
 * What the account was asked to be made with: the everyday key and daily limit sent to the
 * factory, kept from the creation or from the backup file. Whoever creates an account first sets
 * them, so they are checked against the account's own.
 */
export interface AskedSettings {
  everydayKey: Address;
  dailyCap: bigint;
}

const ASKED_KEY = "okean.quantum.asked";

const askedKey = (chainId: number, account: Address) =>
  `${ASKED_KEY}.${chainId}.${account.toLowerCase()}`;

/** The settings `account` was asked to be made with on chain `chainId`, if this browser knows. */
export function askedSettings(chainId: number, account: Address): AskedSettings | null {
  try {
    const value = JSON.parse(read(askedKey(chainId, account)) ?? "null") as unknown;
    if (
      typeof value !== "object" ||
      value === null ||
      !("everydayKey" in value) ||
      !("dailyCap" in value) ||
      typeof value.everydayKey !== "string" ||
      !isAddress(value.everydayKey, { strict: false }) ||
      typeof value.dailyCap !== "string" ||
      !/^\d+$/.test(value.dailyCap)
    ) {
      return null;
    }
    return { everydayKey: getAddress(value.everydayKey), dailyCap: BigInt(value.dailyCap) };
  } catch {
    return null;
  }
}

export function rememberAsked(chainId: number, account: Address, asked: AskedSettings) {
  try {
    localStorage.setItem(
      askedKey(chainId, account),
      JSON.stringify({ everydayKey: asked.everydayKey, dailyCap: asked.dailyCap.toString() }),
    );
  } catch {
    // Storage blocked: the backup file holds them too.
  }
  notify();
}

/**
 * How the account differs from what it was asked to be made with for `wallet`: another everyday
 * key, another daily limit, or both. Empty when it matches, or when nothing was asked here for
 * this wallet.
 */
export function settingsDifferences(
  asked: AskedSettings | null,
  state: Pick<QuantumAccountState, "everydayKey" | "dailyCap">,
  wallet: Address,
): ("everydayKey" | "dailyCap")[] {
  if (asked === null || asked.everydayKey.toLowerCase() !== wallet.toLowerCase()) return [];
  const out: ("everydayKey" | "dailyCap")[] = [];
  if (asked.everydayKey.toLowerCase() !== state.everydayKey.toLowerCase()) out.push("everydayKey");
  if (asked.dailyCap !== state.dailyCap) out.push("dailyCap");
  return out;
}

/**
 * Where signed messages wait until they land, and where key trees' public parts are kept: the
 * browser's IndexedDB, through the SDK's stores. Made on first use.
 */
let stores: { pending: QuantumPendingStore; trees: QuantumTreeCache } | null = null;

export function quantumStores() {
  stores ??= { pending: indexedDbPendingStore(), trees: indexedDbTreeCache() };
  return stores;
}

/** Puts other stores in place, such as memory stores in tests. */
export function setQuantumStores(next: { pending: QuantumPendingStore; trees: QuantumTreeCache }) {
  stores = next;
  notify();
}

/**
 * Whether this browser can hold a lock across its tabs. The SDK's helpers take the lock; without
 * it they would sign unlocked, so the page signs nothing.
 */
export function canLockAcrossTabs(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";
}

/** Whether this browser can keep signed messages: without IndexedDB, nothing is signed here. */
export function quantumStoresAvailable(): boolean {
  return stores !== null || typeof indexedDB !== "undefined";
}

/** The signed message waiting for the account's live key, if any. */
export async function readPendingMessage(
  chainId: number,
  account: Address,
  state: Pick<QuantumAccountState, "root" | "nextLeaf">,
): Promise<PendingQuantumMessage | null> {
  const message = await quantumStores().pending.get(
    pendingKey(chainId, account, state.root, state.nextLeaf),
  );
  return message ?? null;
}

/** What a signed message does, in words: a withdrawal, allowing a market, or another call. */
export function describeMessage(
  message: Pick<PendingQuantumMessage, "account" | "target" | "data">,
  symbol: string,
  formatAmount: (units: bigint) => string,
): string {
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data: message.data });
    if (call.functionName === "transfer") {
      const [to, amount] = call.args;
      return `Withdraw ${formatAmount(amount)} ${symbol} to ${to.slice(0, 6)}…${to.slice(-4)}`;
    }
  } catch {
    // Not a token transfer.
  }
  if (message.target.toLowerCase() === message.account.toLowerCase()) {
    try {
      const call = decodeFunctionData({ abi: quantumAccountAbi, data: message.data });
      if (call.functionName === "allowMarket") {
        const [market] = call.args as readonly [Address];
        return `Allow market ${market.slice(0, 6)}…${market.slice(-4)}`;
      }
      if (call.functionName === "setEverydayKey") {
        const [key] = call.args as readonly [Address];
        return `Make ${key.slice(0, 6)}…${key.slice(-4)} the everyday key`;
      }
      if (call.functionName === "setDailyCap") {
        const [cap] = call.args as readonly [bigint];
        return `Set the daily limit to ${formatAmount(cap)} ${symbol}`;
      }
      if (call.functionName === "rotate") return "Move the account to a new key tree";
    } catch {
      // Another call on the account.
    }
  }
  return `A call to ${message.target.slice(0, 6)}…${message.target.slice(-4)}`;
}

const listeners = new Set<() => void>();
let version = 0;
function notify() {
  version++;
  for (const listener of listeners) listener();
}
/** Moves on each time a remembered account or a stored signature changes on this page. */
export function quantumStoreVersion(): number {
  return version;
}
/** Calls `onChange` when a remembered account or a stored signature changes on this page. */
export function subscribeQuantumStore(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

// ---------------------------------------------------------------------------------------------
// The backup file.

export const BACKUP_FORMAT = "okean-quantum-account-backup";

export interface QuantumBackup {
  format: typeof BACKUP_FORMAT;
  /** 2: OQA1 rev 2, with a master secret from which each chain's keys are derived. */
  version: 2;
  chainId: number;
  network: string;
  factory: Address;
  account: Address;
  everydayKey: Address;
  dailyCap: string;
  pubSeed: Hex;
  root: Hex;
  /** Secret: every key tree of the account is derived from it. */
  master: Hex;
  /** ISO 8601, UTC. */
  createdAt: string;
}

const addr = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "not an address")
  .transform((v): Address => getAddress(v));

const bytes32 = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "not 32 bytes")
  .transform((v) => v.toLowerCase() as Hex);

const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(2),
  chainId: z.number().int(),
  network: z.string(),
  factory: addr,
  account: addr,
  everydayKey: addr,
  dailyCap: z.string().regex(/^\d+$/),
  pubSeed: bytes32,
  root: bytes32,
  master: bytes32,
  createdAt: z.string(),
});

/** The backup file's contents, as text. */
export function backupText(backup: QuantumBackup): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** The backup file's name: the chain and the account, no dates. */
export function backupFileName(backup: Pick<QuantumBackup, "chainId" | "account">): string {
  return `okean-quantum-account-${backup.chainId}-${backup.account.slice(2, 10).toLowerCase()}.json`;
}

/** Reads a backup file. Throws with a plain message on anything else. */
export function parseBackup(text: string): QuantumBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("This file is not a quantum account backup.");
  }
  const result = backupSchema.safeParse(json);
  if (!result.success) throw new Error("This file is not a quantum account backup.");
  return result.data as QuantumBackup;
}

/**
 * The master secret from what the visitor pasted or loaded: a backup file's text, or the secret
 * itself as 64 hex digits, with or without 0x.
 */
export function masterFrom(text: string): Hex {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return parseBackup(trimmed).master;
  const value = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("A master secret is 64 hexadecimal digits, or load the backup file.");
  }
  return value.toLowerCase() as Hex;
}

// ---------------------------------------------------------------------------------------------
// Writes, all from the connected wallet.

/** The connected wallet as a viem wallet client on chain `chainId`, for the SDK's helpers. */
async function walletClient(chainId: number): Promise<WalletClient> {
  const { config, core } = await loadWallet();
  return (await core.getWalletClient(config, { chainId })) as unknown as WalletClient;
}

/**
 * `key`'s quantum account factory and the block its deployment starts from, where the SDK looks
 * for the factory's record of an account. Throws on a network without one.
 */
function factoryOf(key: NetworkKey): { factory: Address; fromBlock: bigint } {
  const factory = quantumFactoryFor(key);
  if (factory === null) throw new Error("Quantum accounts are not deployed on this network.");
  return { factory, fromBlock: BigInt(deploymentsByNetwork[key]?.deployBlock ?? 0) };
}

/**
 * The address the factory gives the account of `tree`, known before it is deployed: one account
 * per tree, from its public seed and root alone.
 */
export function predictAccount(
  client: PublicClient,
  factory: Address,
  tree: Pick<QuantumTree, "root" | "keys">,
): Promise<Address> {
  return predictQuantumAccount(client, { factory, pubSeed: tree.keys.pubSeed, root: tree.root });
}

/**
 * Deploys the account for the connected wallet as its everyday key, through the SDK, which waits
 * for it and reports any difference between the everyday key and daily limit asked for and those
 * the account has: the factory returns an account that already exists for the tree unchanged.
 * Differences are accepted here and returned, because the page keeps what was asked and offers
 * nothing but setting the account as asked, or withdrawing everything, until it matches.
 */
export async function createQuantumAccount(
  key: NetworkKey,
  args: Omit<Parameters<typeof createAccountWith>[2], "factory" | "acceptDifferences">,
): Promise<CreatedQuantumAccount> {
  const { factory } = factoryOf(key);
  return createAccountWith(await walletClient(NETWORKS[key].CHAIN_ID), clientFor(key), {
    factory,
    ...args,
    acceptDifferences: true,
  });
}

/** Sends `amount` of the margin token from the wallet into the account. */
export async function depositToAccount(
  chainId: number,
  token: Address,
  account: Address,
  amount: bigint,
): Promise<Hash> {
  const { config, core } = await loadWallet();
  const { request } = await core.simulateContract(config, {
    chainId,
    address: token,
    abi: erc20Abi,
    functionName: "transfer",
    args: [account, amount],
  });
  return core.writeContract(config, request);
}

/** The call a withdrawal signs: the margin token's transfer of `amount` to `to`. */
export function withdrawalCall(token: Address, to: Address, amount: bigint): QuantumCall {
  return {
    target: token,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
    gas: TRANSFER_GAS,
  };
}

/** The call that lets the everyday key trade `market`: allowMarket on the account itself. */
export function allowMarketCall(account: Address, market: Address): QuantumCall {
  return {
    target: account,
    value: 0n,
    data: encodeFunctionData({
      abi: quantumAccountAbi,
      functionName: "allowMarket",
      args: [market],
    }),
    gas: ALLOW_MARKET_GAS,
  };
}

/**
 * The account's current key tree from `master`: the SDK refuses an account whose public seed is
 * not what `master` derives for this chain. Built once (with progress) and then kept.
 */
export async function treeForAccount(
  key: NetworkKey,
  account: Address,
  master: Hex,
  onProgress?: (done: number) => void,
): Promise<QuantumTree> {
  return (await currentTree(key, account, master, onProgress)).tree;
}

async function currentTree(
  key: NetworkKey,
  account: Address,
  master: Hex,
  onProgress?: (done: number) => void,
) {
  // The SDK adopts only an account the factory made for this master secret's first tree.
  const keys = await adoptQuantumAccount(clientFor(key), { account, master, ...factoryOf(key) });
  const tree = await loadQuantumTree(keys, {
    cache: quantumStores().trees,
    ...(onProgress ? { onProgress } : {}),
  });
  if (tree.root.toLowerCase() !== keys.root.toLowerCase()) {
    throw new Error("This master secret does not make this account's keys. Nothing was signed.");
  }
  return { tree, keys };
}

/** The account's current tree and the next one the master secret derives, ready to rotate to. */
export interface Rotation {
  master: Hex;
  tree: QuantumTree;
  next: QuantumTree;
  /** The next tree's rotation number: 1 for the account's first move. */
  rotation: number;
}

/**
 * Builds what a move to a new key tree needs: the current tree, and the next one `master` derives
 * for this chain (built once, about 20 seconds, with progress, then kept).
 */
export async function prepareRotation(
  key: NetworkKey,
  account: Address,
  master: Hex,
  onProgress?: (done: number) => void,
): Promise<Rotation> {
  const { tree, keys } = await currentTree(key, account, master);
  const nextKeys = quantumKeysFor(master, keys.chainId, keys.rotation + 1);
  const next = await loadQuantumTree(nextKeys, {
    cache: quantumStores().trees,
    ...(onProgress ? { onProgress } : {}),
  });
  return { master, tree, next: { ...next, keys: nextKeys }, rotation: nextKeys.rotation };
}

/**
 * Moves the account to the prepared next tree through the SDK's rotateQuantumAccount: a plain
 * rotate() signed with the current tree, under the account's lock and through the pending store.
 */
export async function sendRotation(
  key: NetworkKey,
  account: Address,
  rotation: Rotation,
): Promise<Hash> {
  return rotateQuantumAccount(await walletClient(NETWORKS[key].CHAIN_ID), clientFor(key), {
    account,
    ...factoryOf(key),
    master: rotation.master,
    tree: rotation.tree,
    next: rotation.next,
    pending: quantumStores().pending,
  });
}

/**
 * Signs `call` with the account's next key and sends it, through the SDK: it holds the account's
 * lock across tabs, sends a stored message for that key again instead of signing, refuses a
 * different call for it, and stores a new message before sending it.
 */
export async function signAndSend(
  chainId: number,
  client: PublicClient,
  account: Address,
  tree: QuantumTree,
  call: QuantumCall,
): Promise<Hash> {
  return executeQuantum(await walletClient(chainId), client, {
    account,
    tree,
    call,
    pending: quantumStores().pending,
  });
}

/** Sends again, exactly as signed, the stored message for the account's live key. */
export async function sendAgain(
  chainId: number,
  client: PublicClient,
  account: Address,
): Promise<Hash> {
  const hash = await resendPending(await walletClient(chainId), client, {
    account,
    pending: quantumStores().pending,
  });
  if (hash === null) throw new Error("No signed message is waiting for this account's next key.");
  return hash;
}

/** What `execute` reported in `receipt`: whether the call inside it succeeded, with its key. */
export function executedIn(
  receipt: Pick<TransactionReceipt, "logs">,
  account: Address,
): { leaf: number; success: boolean } | null {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== account.toLowerCase()) continue;
    try {
      const event = decodeEventLog({ abi: quantumAccountAbi, data: log.data, topics: log.topics });
      if (event.eventName === "Executed") {
        return { leaf: Number(event.args.leaf), success: event.args.success };
      }
    } catch {
      // Another of the account's events.
    }
  }
  return null;
}

/**
 * Throws unless `receipt` shows the signed call went through. The key is used up either way: a
 * call that failed inside `execute` did nothing, and says so.
 */
export function checkExecuted(account: Address, receipt: Pick<TransactionReceipt, "logs">) {
  const result = executedIn(receipt, account);
  if (result === null) {
    throw new Error(
      "The account did not report the signed call as done. Check its balance before signing again.",
    );
  }
  if (!result.success) {
    throw new Error(
      `One-time key ${result.leaf + 1} was used, but the call inside it failed, so it did nothing. Check the account and sign again.`,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Trading through the account: the trade page routes its market writes through `everyday`.

let through: Address | null = null;
const throughListeners = new Set<() => void>();

/**
 * Makes the page's market writes go through quantum account `account`, signed by the wallet as
 * its everyday key; null sends them from the wallet itself again.
 */
export function setTradingThrough(account: Address | null) {
  if (account === through) return;
  through = account;
  for (const listener of throughListeners) listener();
}

/** The quantum account the page's market writes go through, or null for the wallet. */
export function tradingThrough(): Address | null {
  return through;
}

export function subscribeTradingThrough(onChange: () => void): () => void {
  throughListeners.add(onChange);
  return () => throughListeners.delete(onChange);
}
