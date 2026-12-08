"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ChangeEvent } from "react";
import type { Address, Hex } from "viem";
import { AppLink as Link } from "@/components/AppLink";
import { useUsdcAddress } from "@/hooks/useAccount";
import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNetwork } from "@/hooks/useNetwork";
import {
  useAskedSettings,
  useLastUse,
  usePendingMessage,
  useQuantumAccountState,
  useRememberedAccount,
  useTokenBalance,
} from "@/hooks/useQuantum";
import { useTransaction } from "@/hooks/useTransaction";
import { useConnection } from "@/hooks/useWallet";
import { parseAmountInput, parseUsdcInput, usdcToInput } from "@/lib/amount";
import { clientFor } from "@/lib/client";
import { formatUsdc, formatUtc, shortAddress, USDC_DECIMALS } from "@/lib/format";
import { DEMO_NETWORK_KEYS, explorerAddressUrl, NETWORKS } from "@/lib/network";
import {
  newQuantumMaster,
  quantumKeysFor,
  type DerivedQuantumKeys,
  type QuantumTree,
} from "@/lib/oqa1/oqa1";
import { loadQuantumTree } from "@/lib/oqa1/treeCache";
import {
  BACKUP_FORMAT,
  backupFileName,
  backupText,
  canLockAcrossTabs,
  createQuantumAccount,
  depositToAccount,
  forgetAccount,
  leftToday,
  masterFrom,
  parseBackup,
  predictAccount,
  prepareRotation,
  ROTATE_WARN_LEAF,
  sendRotation,
  quantumStores,
  quantumStoresAvailable,
  readQuantumAccount,
  rememberAccount,
  rememberAsked,
  ROTATE_LEAF,
  setDailyCapCall,
  setEverydayKeyCall,
  settingsDifferences,
  withdrawalCall,
  checkExecuted,
  type AskedSettings,
  type QuantumAccountState,
  type Rotation,
} from "@/lib/quantumAccount";
import { Pill } from "./Pill";
import { PreviewEmpty } from "./PreviewEmpty";
import styles from "./QuantumAccountView.module.css";
import {
  BUILDING_KEYS,
  FileButton,
  PendingMessage,
  plainly,
  Progress,
  SecretField,
  useQuantumSigning,
} from "./QuantumSigning";
import tradeStyles from "./TradeView.module.css";
import { TxStatus } from "./TxStatus";
import ui from "./ui.module.css";

/** The line every part of the site uses for what the account does. */
export const QUANTUM_LINE = "Your margin can only leave this account with a quantum-resistant key.";

/** The default daily limit on what the everyday key may deposit into markets, in whole tokens. */
const DEFAULT_DAILY_CAP = "1000";

/** The quantum account page for one network: `factory` is its quantum account factory. */
export function QuantumAccountView({
  factory,
  marketFactory,
}: {
  factory: Address | null;
  marketFactory: Address | null;
}) {
  const network = useNetwork();
  if (!network.IS_TESTNET) return <QuantumChooser />;
  return (
    <div className={`${tradeStyles.page} ${tradeStyles.tall}`}>
      <QuantumHead />
      {factory === null || marketFactory === null ? (
        <PreviewEmpty>
          Quantum accounts open on {network.CHAIN_LABEL} once their contracts are deployed there.
        </PreviewEmpty>
      ) : (
        <QuantumForWallet factory={factory} marketFactory={marketFactory} />
      )}
    </div>
  );
}

/** Shown while the browser reads the link. */
export function QuantumLoading() {
  return (
    <div className={`${tradeStyles.page} ${tradeStyles.tall}`}>
      <header className={tradeStyles.head}>
        <h1>Quantum account</h1>
      </header>
      <p className={ui.empty} role="status">
        Loading&hellip;
      </p>
    </div>
  );
}

function QuantumHead() {
  const network = useNetwork();
  const m = useMarginSymbol();
  return (
    <header className={tradeStyles.head}>
      <h1>Quantum account</h1>
      <p className={tradeStyles.pills}>
        {network.IS_DEMO && <Pill tone="accent">Demo</Pill>}
        <Pill>{network.CHAIN_NAME}</Pill>
      </p>
      <p className={styles.lead}>{QUANTUM_LINE}</p>
      <p className={ui.hint}>
        A quantum account is a contract that holds your {m} for trading. Your wallet trades from it
        as its everyday key, on Okean markets only. Moving {m} anywhere else takes a signature from
        a master secret made in your browser, checked on chain with hash-based cryptography.
        {network.IS_DEMO && " Demo markets only: test tokens of no value."}{" "}
        <Link href="/docs/#quantum-accounts">How quantum accounts work</Link>
      </p>
    </header>
  );
}

/** A mainnet build's page without a demo network in its link: pick one. */
function QuantumChooser() {
  return (
    <div className={`${tradeStyles.page} ${tradeStyles.tall}`}>
      <header className={tradeStyles.head}>
        <h1>Quantum account</h1>
        <p className={styles.lead}>{QUANTUM_LINE}</p>
        <p className={ui.hint}>
          Quantum accounts are open on the demo markets for now, with tokens of no value. Pick a
          demo network. <Link href="/docs/#quantum-accounts">How quantum accounts work</Link>
        </p>
      </header>
      <ul className={tradeStyles.picker}>
        {DEMO_NETWORK_KEYS.map((key) => (
          <li key={key}>
            <Link href={`/quantum/?chain=${NETWORKS[key].CHAIN_ID}`} className={tradeStyles.pick}>
              <span className={tradeStyles.pickName}>{NETWORKS[key].CHAIN_NAME}</span>
              <Pill tone="accent">Demo</Pill>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function QuantumForWallet({
  factory,
  marketFactory,
}: {
  factory: Address;
  marketFactory: Address;
}) {
  const connection = useConnection();
  const wallet = connection.status === "connected" ? connection.address : undefined;
  const network = useNetwork();
  const account = useRememberedAccount(wallet);
  const state = useQuantumAccountState(account);
  const asked = useAskedSettings(account);
  const token = useUsdcAddress(marketFactory);
  const m = useMarginSymbol();

  if (wallet === undefined) {
    return (
      <p className={ui.empty}>
        Connect a wallet. It becomes the account&rsquo;s everyday key: it trades from the account,
        but cannot move {m} out of it.
      </p>
    );
  }
  if (account === null) {
    return (
      <>
        <CreateAccount factory={factory} wallet={wallet} />
        <FindAccount wallet={wallet} />
      </>
    );
  }
  if (state.isPending) {
    return (
      <p className={ui.hint} role="status">
        Reading your quantum account from {network.CHAIN_LABEL}&hellip;
      </p>
    );
  }
  if (state.isError) {
    return (
      <div className={ui.empty} role="alert">
        <p>{network.CHAIN_LABEL} did not answer. Your account loads as soon as it does.</p>
        <button type="button" className={ui.buttonQuiet} onClick={() => void state.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  // An account made for this wallet but created first by someone else with other settings is
  // offered only the signed ways back: set as asked, or everything withdrawn.
  const differences = state.data ? settingsDifferences(asked, state.data, wallet) : [];
  const mismatch =
    state.data === null
      ? `No quantum account is deployed at ${shortAddress(account)} on ${network.CHAIN_LABEL}.`
      : state.data.everydayKey.toLowerCase() !== wallet.toLowerCase() && differences.length === 0
        ? `The account at ${shortAddress(account)} has another everyday key, ${shortAddress(state.data.everydayKey)}. Connect that wallet to use it.`
        : null;
  if (mismatch !== null || state.data === null) {
    return (
      <div className={ui.empty} role="alert">
        <p>{mismatch}</p>
        <button
          type="button"
          className={ui.buttonQuiet}
          onClick={() => forgetAccount(network.CHAIN_ID, wallet)}
        >
          Use another account
        </button>
      </div>
    );
  }
  if (differences.length > 0 && asked !== null) {
    return (
      <NotAsAsked
        account={account}
        state={state.data}
        asked={asked}
        differences={differences}
        token={token.data}
        wallet={wallet}
      />
    );
  }
  return (
    <>
      <AccountOverview account={account} state={state.data} token={token.data} wallet={wallet} />
      <DepositToAccount account={account} token={token.data} wallet={wallet} />
      <TradeThrough state={state.data} />
      <WithdrawWithSecret account={account} state={state.data} token={token.data} wallet={wallet} />
      <RotateKeys account={account} state={state.data} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Making the account.

type Made = {
  master: Hex;
  tree: QuantumTree & { keys: DerivedQuantumKeys };
  account: Address;
  dailyCap: bigint;
};

function CreateAccount({ factory, wallet }: { factory: Address; wallet: Address }) {
  const network = useNetwork();
  const m = useMarginSymbol();
  const ids = { cap: useId(), hint: useId(), saved: useId() };
  const [capText, setCapText] = useState(DEFAULT_DAILY_CAP);
  const [progress, setProgress] = useState<number | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tx = useTransaction();
  const cap = parseAmountInput(capText, USDC_DECIMALS, m);

  async function makeKeys(event: React.FormEvent) {
    event.preventDefault();
    if (!cap.ok) return;
    setError(null);
    setProgress(0);
    try {
      // One master secret; this chain's first key tree is derived from it. The tree's public
      // part is kept, so later signatures take a moment instead of building every key.
      const master = newQuantumMaster();
      const keys = quantumKeysFor(master, network.CHAIN_ID, 0);
      const built = await loadQuantumTree(keys, {
        cache: quantumStores().trees,
        onProgress: setProgress,
      });
      const tree = { ...built, keys };
      // One account per key tree: its address follows from the public seed and root alone.
      const account = await predictAccount(clientFor(network.KEY), factory, tree);
      setMade({ master, tree, account, dailyCap: cap.value });
    } catch (e) {
      setError(
        e instanceof Error && /32 bytes/.test(e.message)
          ? e.message
          : `${network.CHAIN_LABEL} did not answer, so the account's address is not known yet. Try again.`,
      );
    } finally {
      setProgress(null);
    }
  }

  function download() {
    if (made === null) return;
    const backup = {
      format: BACKUP_FORMAT,
      version: 2,
      chainId: network.CHAIN_ID,
      network: network.WALLET_CHAIN_NAME,
      factory,
      account: made.account,
      everydayKey: wallet,
      dailyCap: made.dailyCap.toString(),
      pubSeed: made.tree.keys.pubSeed,
      root: made.tree.root,
      master: made.master,
      createdAt: new Date().toISOString(),
    } as const;
    const url = URL.createObjectURL(new Blob([backupText(backup)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = backupFileName(backup);
    link.click();
    URL.revokeObjectURL(url);
  }

  async function deploy() {
    if (made === null || !saved) return;
    const { tree, account, dailyCap } = made;
    // Whoever creates the tree's account first sets its everyday key and daily limit, and the
    // factory returns an existing account unchanged. What was asked is kept, so the account page
    // offers to set it as asked, or to withdraw everything, if another creation got there first.
    rememberAsked(network.CHAIN_ID, account, { everydayKey: wallet, dailyCap });
    const ok = await tx.run([
      {
        label: "Create quantum account",
        send: async () =>
          (
            await createQuantumAccount(network.KEY, {
              everydayKey: wallet,
              tree,
              dailyCap,
            })
          ).hash,
      },
    ]);
    if (!ok) return;
    // The master secret is dropped from the page: from here on it lives only where the visitor
    // saved it.
    setMade(null);
    rememberAccount(network.CHAIN_ID, wallet, account);
  }

  return (
    <section aria-labelledby="create-title" className={ui.section}>
      <h2 id="create-title">Create your quantum account</h2>
      {made === null ? (
        <form className={ui.panel} onSubmit={makeKeys} noValidate aria-label="Create keys">
          <p className={ui.hint}>
            Your browser makes a master secret and 1,024 one-time keys from it, which takes about 20
            seconds. The master secret is shown to you once, to save. It is never sent anywhere and
            this site keeps no copy.
          </p>
          <div className={ui.field}>
            <label htmlFor={ids.cap}>Daily limit for the everyday key ({m})</label>
            <input
              id={ids.cap}
              className={ui.input}
              inputMode="decimal"
              autoComplete="off"
              value={capText}
              onChange={(e) => setCapText(e.target.value)}
              aria-describedby={ids.hint}
              aria-invalid={!cap.ok}
            />
            <p id={ids.hint} className={ui.hint}>
              The most your wallet may deposit into markets from the account each day. Changing it
              later takes the master secret.
            </p>
            {!cap.ok && (
              <p role="alert" className={ui.error}>
                {cap.message}
              </p>
            )}
          </div>
          {progress !== null && <Progress value={progress} label={BUILDING_KEYS} />}
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={progress !== null || !cap.ok}>
              Make my master secret
            </button>
          </div>
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
        </form>
      ) : (
        <div className={ui.panel}>
          <p className={ui.warn}>
            Save this master secret now. It is shown only this once. Without it nothing can ever
            leave the account, and nobody can recover it for you. Anyone who has it can move
            everything in the account.
          </p>
          <p className={styles.seedLabel} id="seed-label">
            Master secret
          </p>
          <code className={styles.seed} aria-labelledby="seed-label">
            {made.master}
          </code>
          <dl className={ui.stats}>
            <div>
              <dt>Daily limit</dt>
              <dd>
                {formatUsdc(made.dailyCap)} {m}
              </dd>
            </div>
          </dl>
          <p className={ui.hint}>
            The account&rsquo;s address is shown here once it is created. Send nothing to it before
            then.
          </p>
          <div className={ui.actions}>
            <button type="button" className={ui.buttonQuiet} onClick={download}>
              Download backup file
            </button>
          </div>
          <label className={ui.check} htmlFor={ids.saved}>
            <input
              id={ids.saved}
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
            />
            I have saved the master secret or the backup file somewhere safe.
          </label>
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              disabled={!saved || tx.busy}
              onClick={() => void deploy()}
            >
              Deploy my account
            </button>
          </div>
          <TxStatus state={tx.state} steps={1} doneText="Quantum account created." />
        </div>
      )}
    </section>
  );
}

/** An account made earlier, from its backup file or its address. */
function FindAccount({ wallet }: { wallet: Address }) {
  const network = useNetwork();
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** `asked`: the settings a backup file says the account was asked to be made with. */
  async function adopt(account: string, asked?: AskedSettings) {
    setError(null);
    if (!/^0x[0-9a-fA-F]{40}$/.test(account)) {
      setError("Enter the account's address, 0x and 40 hexadecimal digits.");
      return;
    }
    setBusy(true);
    try {
      const state = await readQuantumAccount(clientFor(network.KEY), account as Address);
      if (state === null) {
        setError(`No quantum account is deployed at that address on ${network.CHAIN_LABEL}.`);
      } else if (
        state.everydayKey.toLowerCase() !== wallet.toLowerCase() &&
        asked?.everydayKey.toLowerCase() !== wallet.toLowerCase()
      ) {
        setError(
          "That account has another everyday key. Connect that wallet to use it. If it was made for this wallet, load its backup file instead.",
        );
      } else {
        // Made for this wallet: if another creation set it otherwise, the page says so.
        if (asked) rememberAsked(network.CHAIN_ID, account as Address, asked);
        rememberAccount(network.CHAIN_ID, wallet, account as Address);
      }
    } catch {
      setError(`${network.CHAIN_LABEL} did not answer. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  async function fromFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      // Only the address is read from the file; the master secret in it is not kept.
      const backup = parseBackup(await file.text());
      if (backup.chainId !== network.CHAIN_ID) {
        setError(`That backup is for chain ${backup.chainId}, not ${network.CHAIN_LABEL}.`);
        return;
      }
      await adopt(backup.account, {
        everydayKey: backup.everydayKey,
        dailyCap: BigInt(backup.dailyCap),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "This file is not a quantum account backup.");
    }
  }

  return (
    <section aria-labelledby="find-title" className={ui.section}>
      <h2 id="find-title">Already have one?</h2>
      <form
        className={ui.panel}
        noValidate
        aria-label="Find your account"
        onSubmit={(e) => {
          e.preventDefault();
          void adopt(text.trim());
        }}
      >
        <div className={ui.field}>
          <label htmlFor={id}>Account address</label>
          <div className={ui.inputRow}>
            <input
              id={id}
              className={ui.input}
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className={ui.buttonQuiet} disabled={busy}>
              Use
            </button>
          </div>
        </div>
        <FileButton label="Load backup file" onChange={fromFile} />
        {error && (
          <p role="alert" className={ui.error}>
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// The account.

function AccountOverview({
  account,
  state,
  token,
  wallet,
}: {
  account: Address;
  state: QuantumAccountState;
  token: Address | undefined;
  wallet: Address;
}) {
  const network = useNetwork();
  const m = useMarginSymbol();
  const balance = useTokenBalance(token, account);
  const keysLeft = Math.max(ROTATE_LEAF - state.nextLeaf, 0);
  const lastUse = useLastUse(account, state.nextLeaf);
  return (
    <section aria-labelledby="account-title" className={ui.section}>
      <h2 id="account-title">Your account</h2>
      <div className={ui.card}>
        <dl className={ui.stats}>
          <div>
            <dt>Address</dt>
            <dd className="num">
              <a href={explorerAddressUrl(network, account)} target="_blank" rel="noreferrer">
                {shortAddress(account)}
              </a>
            </dd>
          </div>
          <div>
            <dt>Held in the account</dt>
            <dd>{balance.data === undefined ? "…" : `${formatUsdc(balance.data)} ${m}`}</dd>
          </div>
          <div>
            <dt>Left to deposit today</dt>
            <dd>
              {formatUsdc(leftToday(state))} of {formatUsdc(state.dailyCap)} {m}
            </dd>
          </div>
          <div>
            <dt>One-time keys left</dt>
            <dd className="num">{keysLeft.toLocaleString("en-US")}</dd>
          </div>
          <div>
            <dt>Last key used</dt>
            <dd>
              {state.nextLeaf === 0
                ? "None yet"
                : `Key ${state.nextLeaf.toLocaleString("en-US")}${
                    lastUse.data?.at != null ? `, ${formatUtc(lastUse.data.at)}` : ""
                  }`}
            </dd>
          </div>
        </dl>
        <p className={ui.hint}>
          Everyday key: your wallet, {shortAddress(wallet)}. Margin withdrawn from a market comes
          back here, never to the wallet.
        </p>
        {state.nextLeaf >= ROTATE_WARN_LEAF && <FewKeysLeft state={state} />}
      </div>
    </section>
  );
}

function DepositToAccount({
  account,
  token,
  wallet,
}: {
  account: Address;
  token: Address | undefined;
  wallet: Address;
}) {
  const network = useNetwork();
  const m = useMarginSymbol();
  const id = useId();
  const hintId = useId();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const tx = useTransaction();
  const funds = useTokenBalance(token, wallet);
  const parsed = parseUsdcInput(text, funds.data, m);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!parsed.ok || token === undefined) return;
    const amount = parsed.value;
    const ok = await tx.run([
      {
        label: `Send ${m} to the account`,
        send: () => depositToAccount(network.CHAIN_ID, token, account, amount),
      },
    ]);
    if (ok) {
      setText("");
      setTouched(false);
    }
  }

  return (
    <section aria-labelledby="deposit-title" className={ui.section}>
      <h2 id="deposit-title">Deposit</h2>
      <form className={ui.panel} onSubmit={submit} noValidate aria-label="Deposit to the account">
        <div className={ui.field}>
          <label htmlFor={id}>Amount ({m})</label>
          <div className={ui.inputRow}>
            <input
              id={id}
              className={ui.input}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-describedby={hintId}
              aria-invalid={touched && !parsed.ok}
            />
            <button
              type="button"
              className={ui.buttonQuiet}
              disabled={!funds.data}
              onClick={() => funds.data && setText(usdcToInput(funds.data))}
            >
              Max
            </button>
          </div>
          <p id={hintId} className={ui.hint}>
            {funds.data === undefined
              ? `Reading your ${m} balance…`
              : `Wallet balance: ${formatUsdc(funds.data)} ${m}.`}{" "}
            {network.IS_DEMO && (
              <>
                Free {m} comes from the faucet in the{" "}
                <Link href="/docs/#demo-markets">demo markets docs</Link>.
              </>
            )}
          </p>
          {touched && !parsed.ok && (
            <p role="alert" className={ui.error}>
              {parsed.message}
            </p>
          )}
        </div>
        <div className={ui.actions}>
          <button type="submit" className={ui.button} disabled={tx.busy || token === undefined}>
            Deposit
          </button>
        </div>
        <TxStatus state={tx.state} steps={1} doneText={`${m} is in your quantum account.`} />
      </form>
    </section>
  );
}

function TradeThrough({ state }: { state: QuantumAccountState }) {
  const network = useNetwork();
  const m = useMarginSymbol();
  return (
    <section aria-labelledby="trade-title" className={ui.section}>
      <h2 id="trade-title">Trade</h2>
      <div className={ui.panel}>
        <p>
          Open a demo market and choose <strong>Trade from: Quantum account</strong> above the order
          form. Your wallet signs each step as the everyday key. It can only deposit margin into
          Okean markets, trade, close and withdraw margin, and what comes out of a market lands back
          in this account.
        </p>
        <p className={ui.hint}>
          Deposits into markets count against the daily limit, which starts again at midnight UTC:{" "}
          {formatUsdc(leftToday(state))} {m} left today. The limit counts new deposits only: margin
          already in a market can still be lost through trades made with your wallet.
        </p>
        <p>
          <Link href={network.IS_DEMO ? `/markets/?chain=${network.CHAIN_ID}` : "/markets/"}>
            Go to the markets
          </Link>
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// An account created first by someone else.

/**
 * The account of the visitor's key tree, created first by another transaction with another
 * everyday key or daily limit: the factory makes one account per tree, set by whoever creates it.
 * The master secret still controls it, so it can set the account as asked or withdraw everything
 * to the wallet. Nothing else is offered until it is set as asked: no deposits and no markets,
 * since an allowed market would let another everyday key trade the account's margin.
 */
function NotAsAsked({
  account,
  state,
  asked,
  differences,
  token,
  wallet,
}: {
  account: Address;
  state: QuantumAccountState;
  asked: AskedSettings;
  differences: ("everydayKey" | "dailyCap")[];
  token: Address | undefined;
  wallet: Address;
}) {
  const network = useNetwork();
  const m = useMarginSymbol();
  const queryClient = useQueryClient();
  const pending = usePendingMessage(account, state);
  const balance = useTokenBalance(token, account);
  const signing = useQuantumSigning(account);
  const tx = useTransaction();
  const [secretText, setSecretText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [doing, setDoing] = useState<"settings" | "withdraw">("settings");
  const what = differences
    .map((d) =>
      d === "everydayKey"
        ? `the everyday key ${shortAddress(state.everydayKey)} instead of your wallet`
        : `a daily limit of ${formatUsdc(state.dailyCap)} ${m} instead of ${formatUsdc(asked.dailyCap)} ${m}`,
    )
    .join(", and ");
  const settingSteps = differences.length;

  async function sign(kind: "settings" | "withdraw") {
    setError(null);
    const held = balance.data;
    if (kind === "withdraw" && (token === undefined || held === undefined || held === 0n)) {
      setError(`There is no ${m} in the account to withdraw.`);
      return;
    }
    let tree: QuantumTree;
    try {
      tree = await signing.treeFrom(masterFrom(secretText));
    } catch (e) {
      setError(e instanceof Error ? e.message : "This master secret could not be used.");
      return;
    } finally {
      setSecretText("");
    }
    setDoing(kind);
    tx.reset();
    // One one-time key per step; each signs only once the step before has landed.
    await tx.run(
      kind === "withdraw"
        ? [signing.step("Withdraw everything", tree, withdrawalCall(token!, wallet, held!))]
        : [
            ...(differences.includes("everydayKey")
              ? [
                  signing.step(
                    "Make your wallet the everyday key",
                    tree,
                    setEverydayKeyCall(account, wallet),
                  ),
                ]
              : []),
            ...(differences.includes("dailyCap")
              ? [
                  signing.step(
                    "Set the daily limit",
                    tree,
                    setDailyCapCall(account, asked.dailyCap),
                  ),
                ]
              : []),
          ],
    );
    await queryClient.invalidateQueries({ queryKey: ["chain"] });
  }

  return (
    <section aria-labelledby="not-asked-title" className={ui.section}>
      <h2 id="not-asked-title">Your account was created with other settings</h2>
      <div className={ui.card}>
        <p role="alert" className={ui.warn}>
          Another transaction created this account before yours, with {what}. It is still yours:
          only your master secret can move {m} out of it or change it. Do not deposit to it or trade
          from it until it is set as you asked.
        </p>
        <dl className={ui.stats}>
          <div>
            <dt>Address</dt>
            <dd className="num">
              <a href={explorerAddressUrl(network, account)} target="_blank" rel="noreferrer">
                {shortAddress(account)}
              </a>
            </dd>
          </div>
          <div>
            <dt>Held in the account</dt>
            <dd>{balance.data === undefined ? "…" : `${formatUsdc(balance.data)} ${m}`}</dd>
          </div>
          <div>
            <dt>Everyday key</dt>
            <dd className="num">{shortAddress(state.everydayKey)}</dd>
          </div>
          <div>
            <dt>Daily limit</dt>
            <dd>
              {formatUsdc(state.dailyCap)} {m}
            </dd>
          </div>
        </dl>
      </div>
      {pending.data ? (
        <PendingMessage account={account} message={pending.data} tx={tx} />
      ) : !quantumStoresAvailable() || !canLockAcrossTabs() ? (
        <p className={ui.warn}>
          This browser cannot sign here: it must keep signed messages and keep two of its tabs from
          signing at once. Use a current browser that allows this site to store data.
        </p>
      ) : (
        <form
          className={ui.panel}
          noValidate
          aria-label="Set the account as asked"
          onSubmit={(e) => {
            e.preventDefault();
            void sign("settings");
          }}
        >
          <p>
            Setting it as you asked makes your wallet, {shortAddress(wallet)}, the everyday key and
            the daily limit {formatUsdc(asked.dailyCap)} {m}. It uses{" "}
            {settingSteps === 1 ? "one one-time key" : "two one-time keys"}. Or withdraw everything
            in the account to your wallet with one key, and make a new account.
          </p>
          <SecretField
            account={account}
            value={secretText}
            onChange={setSecretText}
            onError={setError}
            purpose="these changes"
          />
          {signing.progress !== null && <Progress value={signing.progress} label={BUILDING_KEYS} />}
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={signing.building || tx.busy}>
              Sign and set it as asked
            </button>
            <button
              type="button"
              className={ui.buttonQuiet}
              disabled={signing.building || tx.busy || token === undefined}
              onClick={() => void sign("withdraw")}
            >
              Sign and withdraw everything
            </button>
          </div>
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
          <TxStatus
            state={tx.state}
            steps={doing === "withdraw" ? 1 : settingSteps}
            doneText={
              doing === "withdraw"
                ? "Everything in the account was withdrawn to your wallet."
                : "The account is set as you asked."
            }
          />
        </form>
      )}
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.buttonQuiet}
          onClick={() => forgetAccount(network.CHAIN_ID, wallet)}
        >
          Use another account
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Withdrawing with the master secret.

function WithdrawWithSecret({
  account,
  state,
  token,
  wallet,
}: {
  account: Address;
  state: QuantumAccountState;
  token: Address | undefined;
  wallet: Address;
}) {
  const pending = usePendingMessage(account, state);
  // One transaction state for both views: a message is stored as pending before it is sent, so
  // the view changes while its transaction is still on its way.
  const tx = useTransaction();
  return (
    <section aria-labelledby="withdraw-title" className={ui.section}>
      <h2 id="withdraw-title">Withdraw to your wallet</h2>
      {pending.data ? (
        <PendingMessage account={account} message={pending.data} tx={tx} />
      ) : state.nextLeaf >= ROTATE_LEAF ? (
        <p className={ui.warn}>
          Every key but the last has been used. The last key can only move the account to a new key
          tree: do that below, and withdrawals open again on the new tree.
        </p>
      ) : !quantumStoresAvailable() ? (
        <p className={ui.warn}>
          This browser is not keeping site data, so withdrawals cannot be signed here: a signed
          withdrawal must be kept until it lands. Allow this site to store data and reload.
        </p>
      ) : !canLockAcrossTabs() ? (
        <p className={ui.warn}>
          This browser cannot keep two of its tabs from signing at once, so withdrawals cannot be
          signed here. Use a current browser.
        </p>
      ) : (
        <WithdrawForm account={account} token={token} wallet={wallet} tx={tx} />
      )}
    </section>
  );
}

type Tx = ReturnType<typeof useTransaction>;

function WithdrawForm({
  account,
  token,
  wallet,
  tx,
}: {
  account: Address;
  token: Address | undefined;
  wallet: Address;
  tx: Tx;
}) {
  const m = useMarginSymbol();
  const queryClient = useQueryClient();
  const amountId = useId();
  const [amountText, setAmountText] = useState("");
  const [secretText, setSecretText] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signing = useQuantumSigning(account);
  const balance = useTokenBalance(token, account);
  const parsed = parseUsdcInput(amountText, balance.data, m);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    setError(null);
    if (!parsed.ok || token === undefined) return;
    let tree: QuantumTree;
    try {
      tree = await signing.treeFrom(masterFrom(secretText));
    } catch (e) {
      setError(e instanceof Error ? e.message : "This master secret could not be used.");
      return;
    } finally {
      setSecretText("");
    }
    // Reading the next key, signing, storing and sending happen in the SDK under one lock across
    // this browser's tabs; a key that has signed already only sends that message again.
    tx.reset();
    await tx.run([signing.step("Withdraw", tree, withdrawalCall(token, wallet, parsed.value))]);
    await queryClient.invalidateQueries({ queryKey: ["chain"] });
  }

  return (
    <form className={ui.panel} onSubmit={submit} noValidate aria-label="Withdraw">
      <div className={ui.field}>
        <label htmlFor={amountId}>Amount ({m})</label>
        <div className={ui.inputRow}>
          <input
            id={amountId}
            className={ui.input}
            inputMode="decimal"
            autoComplete="off"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            aria-invalid={touched && !parsed.ok}
          />
          <button
            type="button"
            className={ui.buttonQuiet}
            disabled={!balance.data}
            onClick={() => balance.data && setAmountText(usdcToInput(balance.data))}
          >
            Max
          </button>
        </div>
        <p className={ui.hint}>
          {balance.data === undefined
            ? "Reading the account's balance…"
            : `In the account: ${formatUsdc(balance.data)} ${m}. Margin still in a market is withdrawn to the account first, from the market's page.`}{" "}
          It goes to your wallet, {shortAddress(wallet)}.
        </p>
        {touched && !parsed.ok && (
          <p role="alert" className={ui.error}>
            {parsed.message}
          </p>
        )}
      </div>
      <SecretField
        account={account}
        value={secretText}
        onChange={setSecretText}
        onError={setError}
        purpose="this one withdrawal"
      />
      {signing.progress !== null && <Progress value={signing.progress} label={BUILDING_KEYS} />}
      <div className={ui.actions}>
        <button
          type="submit"
          className={ui.button}
          disabled={signing.building || tx.busy || token === undefined}
        >
          Sign and withdraw
        </button>
      </div>
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
      <TxStatus state={tx.state} steps={1} doneText={`${m} withdrawn to your wallet.`} />
    </form>
  );
}

/** The warning once few one-time keys are left: from key 900 on. */
function FewKeysLeft({ state }: { state: QuantumAccountState }) {
  const left = Math.max(ROTATE_LEAF - state.nextLeaf, 0);
  return (
    <p className={ui.warn} role="note">
      {left === 0
        ? "Only the last one-time key is left, and it can only move the account to a new key tree. Move it now, below."
        : `Only ${left.toLocaleString("en-US")} one-time ${left === 1 ? "key is" : "keys are"} left before the last, which can only move the account to a new key tree. Move to a new tree soon, below.`}
    </p>
  );
}

/**
 * Moving the account to a new key tree, through the SDK's rotateQuantumAccount: offered at any
 * time, and the only thing the last key can do. The new tree comes from the same master secret.
 */
function RotateKeys({ account, state }: { account: Address; state: QuantumAccountState }) {
  const network = useNetwork();
  const queryClient = useQueryClient();
  const pending = usePendingMessage(account, state);
  const tx = useTransaction();
  const [secretText, setSecretText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [building, setBuilding] = useState(false);
  const left = Math.max(ROTATE_LEAF - state.nextLeaf, 0);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    let rotation: Rotation;
    setBuilding(true);
    try {
      // A kept tree reports done at once: the bar shows only while keys are built.
      rotation = await prepareRotation(network.KEY, account, masterFrom(secretText), (done) =>
        setProgress(done < 1 ? done : null),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "This master secret could not be used.");
      return;
    } finally {
      setProgress(null);
      setBuilding(false);
      setSecretText("");
    }
    tx.reset();
    await tx.run([
      {
        label: "Move to a new key tree",
        send: () => sendRotation(network.KEY, account, rotation).catch(plainly),
        check: (receipt) => checkExecuted(account, receipt),
      },
    ]);
    await queryClient.invalidateQueries({ queryKey: ["chain"] });
  }

  return (
    <section aria-labelledby="rotate-title" className={ui.section}>
      <h2 id="rotate-title">Move to a new key tree</h2>
      {state.nextLeaf >= ROTATE_WARN_LEAF && <FewKeysLeft state={state} />}
      {pending.data ? (
        <p className={ui.hint}>A signed message is waiting above: finish it first.</p>
      ) : !canLockAcrossTabs() || !quantumStoresAvailable() ? (
        <p className={ui.hint}>This browser cannot sign here.</p>
      ) : (
        <form className={ui.panel} onSubmit={submit} noValidate aria-label="Move to a new key tree">
          <p>
            Each withdrawal or market allowance uses one of the account&rsquo;s one-time keys:{" "}
            {left.toLocaleString("en-US")} are left before the last, which can only do this. Moving
            to a new tree uses one key and gives the account 1,024 new ones, made from the same
            master secret, so your backup file keeps working. Building the new keys takes about 20
            seconds.
          </p>
          <SecretField
            account={account}
            value={secretText}
            onChange={setSecretText}
            onError={setError}
            purpose="this one move"
          />
          {progress !== null && <Progress value={progress} label={BUILDING_KEYS} />}
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={building || tx.busy}>
              Sign and move to a new tree
            </button>
          </div>
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
          <TxStatus
            state={tx.state}
            steps={1}
            doneText="The account has moved to a new key tree."
          />
        </form>
      )}
    </section>
  );
}
