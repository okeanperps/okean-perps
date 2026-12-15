import {ContractFunctionRevertedError, parseGwei} from "viem";
import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {advanceRunes, newRuneState, RUNE_STATUS, runeStepDue} from "../../src/actions/runes.js";
import {loadConfig} from "../../src/config.js";
import {createContext} from "../../src/context.js";
import {createLogger} from "../../src/log.js";
import {type KeeperWallet, Sender} from "../../src/tx.js";
import {randomAddress} from "../random.js";

const NOW = 1_000_000n;
const {minting, mintedOut, sealed, open, failed} = RUNE_STATUS;

type Status = readonly [number, bigint];

/**
 * The keeper's real sender and context over a fake chain whose launcher reports `statuses` (rune
 * 1 first). `refuse` makes the simulation of a step revert with that error name.
 */
function setup(statuses: Status[], opts: {refuse?: Partial<Record<string, string>>; chainId?: number} = {}) {
  const launcher = randomAddress();
  const keeper = randomAddress();
  const lines: Record<string, unknown>[] = [];
  const writes: {functionName: string; args: readonly unknown[]}[] = [];
  const reads: string[] = [];
  const log = createLogger({write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>)});
  const publicClient = {
    readContract: ({functionName, args = []}: {functionName: string; args?: readonly unknown[]}) => {
      reads.push(`${functionName}${args.length > 0 ? `(${String(args[0])})` : ""}`);
      if (functionName === "runeCount") return Promise.resolve(BigInt(statuses.length));
      if (functionName === "status") return Promise.resolve(statuses[Number(args[0] as bigint) - 1]);
      return Promise.reject(new Error(`unexpected read ${functionName}`));
    },
    simulateContract: ({functionName}: {functionName: string}) => {
      const reason = opts.refuse?.[functionName];
      if (reason !== undefined) {
        return Promise.reject(new ContractFunctionRevertedError({abi: [], functionName, message: reason}));
      }
      return Promise.resolve({result: undefined, request: {}});
    },
    getBlock: () => Promise.resolve({baseFeePerGas: parseGwei("0.1")}),
    estimateMaxPriorityFeePerGas: () => Promise.resolve(parseGwei("0.01")),
    estimateContractGas: () => Promise.resolve(1_000_000n),
    getTransactionCount: () => Promise.resolve(3),
    waitForTransactionReceipt: () =>
      Promise.resolve({status: "success", blockNumber: 9n, gasUsed: 900_000n, logs: []}),
  };
  const walletClient = {
    writeContract: (args: {functionName: string; args: readonly unknown[]}) => {
      writes.push({functionName: args.functionName, args: args.args});
      return Promise.resolve(`0x${"cd".repeat(32)}`);
    },
  };
  const {config} = loadConfig({
    RPC_URL: "https://rpc.example.com",
    MAX_FEE_GWEI: "1",
    CHAIN_ID: String(opts.chainId ?? 46630),
    KEEPER_PRIVATE_KEY: generatePrivateKey(),
  });
  const sender = new Sender({
    publicClient: publicClient as never,
    walletClient: walletClient as unknown as KeeperWallet,
    account: keeper,
    maxFeePerGas: config.maxFeePerGas,
    receiptTimeoutMs: 1000,
    retry: {attempts: 0, baseMs: 1, maxMs: 1},
    log,
  });
  const ctx = createContext(publicClient as never, sender, config, log);
  return {ctx, launcher, keeper, lines, writes, reads, state: newRuneState()};
}

describe("rune steps", () => {
  it("are due only when a rune is minted out, or sealed and past its watch period", () => {
    expect(runeStepDue(mintedOut, 0n, NOW)).toBe("seal");
    expect(runeStepDue(sealed, NOW, NOW)).toBe("openMarket");
    expect(runeStepDue(sealed, NOW + 1n, NOW)).toBeNull();
    for (const status of [minting, open, failed]) expect(runeStepDue(status, 0n, NOW)).toBeNull();
  });

  it("seal minted-out runes and open the markets of sealed ones, from the keeper's account", async () => {
    const t = setup([
      [mintedOut, 0n],
      [sealed, NOW - 10n],
      [sealed, NOW + 3600n],
      [minting, 0n],
      [open, 0n],
    ]);
    const summary = await advanceRunes(t.ctx, t.launcher, t.state, NOW);
    expect(summary).toEqual({sealed: [1n], opened: [2n]});
    expect(t.writes).toEqual([
      {functionName: "seal", args: [1n]},
      {functionName: "openMarket", args: [2n]},
    ]);
    const done = t.lines.filter((l) => l.event === "rune_sealed" || l.event === "rune_market_opened");
    expect(done).toEqual([
      expect.objectContaining({event: "rune_sealed", runeId: "1", launcher: t.launcher, gasUsed: "900000"}),
      expect.objectContaining({event: "rune_market_opened", runeId: "2", launcher: t.launcher}),
    ]);
    for (const line of done) expect(line.time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    // Nothing names the keeper's own account.
    expect(JSON.stringify(t.lines).toLowerCase()).not.toContain(t.keeper.slice(2).toLowerCase());
  });

  it("skip quietly when nothing is due", async () => {
    const t = setup([
      [minting, 0n],
      [sealed, NOW + 3600n],
    ]);
    expect(await advanceRunes(t.ctx, t.launcher, t.state, NOW)).toEqual({sealed: [], opened: []});
    expect(t.writes).toHaveLength(0);
    expect(t.lines).toHaveLength(0);
  });

  it("wait without a line on every pass while the factory still refuses a market", async () => {
    const t = setup([[sealed, NOW - 1n]], {refuse: {openMarket: "InsufficientHistory"}});
    await advanceRunes(t.ctx, t.launcher, t.state, NOW);
    await advanceRunes(t.ctx, t.launcher, t.state, NOW);
    expect(t.writes).toHaveLength(0);
    expect(t.lines).toEqual([
      expect.objectContaining({event: "rune_waiting", runeId: "1", step: "openMarket", reason: "InsufficientHistory"}),
    ]);
  });

  it("stop reading runes that are done for good", async () => {
    const t = setup([
      [open, 0n],
      [failed, 0n],
      [minting, 0n],
    ]);
    await advanceRunes(t.ctx, t.launcher, t.state, NOW);
    t.reads.length = 0;
    await advanceRunes(t.ctx, t.launcher, t.state, NOW);
    expect(t.reads).toEqual(["runeCount", "status(3)"]);
  });

  it("refuse to run on a mainnet", async () => {
    for (const chainId of [4663, 99901]) {
      const t = setup([[mintedOut, 0n]], {chainId});
      await expect(advanceRunes(t.ctx, t.launcher, t.state, NOW)).rejects.toThrow(
        `refused on chain ${chainId}`,
      );
      expect(t.writes).toHaveLength(0);
    }
  });
});
