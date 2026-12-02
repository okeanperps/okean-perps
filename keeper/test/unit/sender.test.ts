import {type Address, ContractFunctionRevertedError, parseGwei} from "viem";
import {describe, expect, it} from "vitest";
import {createLogger} from "../../src/log.js";
import {type KeeperWallet, Sender} from "../../src/tx.js";

const target: Address = "0x00000000000000000000000000000000000000b1";
const keeper: Address = "0x00000000000000000000000000000000000000b2";

interface FakeOptions {
  baseFee?: bigint;
  tip?: bigint;
  simulate?: () => Promise<{result: unknown}>;
  failWrites?: Error[];
  pendingNonce?: number;
}

function setup(opts: FakeOptions = {}, dryRun = false) {
  const lines: Record<string, unknown>[] = [];
  const writes: Record<string, unknown>[] = [];
  const failures = [...(opts.failWrites ?? [])];
  let nonceReads = 0;
  const publicClient = {
    simulateContract: opts.simulate ?? (() => Promise.resolve({result: true})),
    getBlock: () => Promise.resolve({baseFeePerGas: opts.baseFee ?? parseGwei("1")}),
    estimateMaxPriorityFeePerGas: () => Promise.resolve(opts.tip ?? parseGwei("0.1")),
    getGasPrice: () => Promise.resolve(parseGwei("1")),
    estimateContractGas: () => Promise.resolve(100_000n),
    getTransactionCount: () => {
      nonceReads++;
      return Promise.resolve(opts.pendingNonce ?? 7);
    },
    waitForTransactionReceipt: () =>
      Promise.resolve({status: "success", blockNumber: 5n, gasUsed: 60_000n, logs: []}),
  };
  const walletClient = {
    writeContract: (args: Record<string, unknown>) => {
      const failure = failures.shift();
      if (failure !== undefined) return Promise.reject(failure);
      writes.push(args);
      return Promise.resolve(`0x${"ab".repeat(32)}`);
    },
  };
  const sender = new Sender({
    publicClient: publicClient as never,
    walletClient: dryRun ? null : (walletClient as unknown as KeeperWallet),
    account: keeper,
    maxFeePerGas: parseGwei("5"),
    receiptTimeoutMs: 1000,
    retry: {attempts: 0, baseMs: 1, maxMs: 1},
    log: createLogger({write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>)}),
  });
  const request = {
    address: target,
    abi: [],
    functionName: "update",
    args: [],
    action: "price_pushed",
    fields: {market: target},
  };
  return {sender, request, lines, writes, nonceReads: () => nonceReads};
}

describe("Sender", () => {
  it("sends with headroom on gas, a capped fee and the pending nonce", async () => {
    const {sender, request, writes, lines} = setup({baseFee: parseGwei("3")});
    const outcome = await sender.send(request);
    expect(outcome.status).toBe("confirmed");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({gas: 120_000n, nonce: 7, maxFeePerGas: parseGwei("5")});
    expect(lines.at(-1)).toMatchObject({event: "price_pushed", gasUsed: "60000"});
  });

  it("counts the nonce up locally between sends", async () => {
    const {sender, request, writes, nonceReads} = setup();
    await sender.send(request);
    await sender.send(request);
    expect(writes.map((w) => w.nonce)).toEqual([7, 8]);
    expect(nonceReads()).toBe(1);
  });

  it("sends nothing when the fee is above the cap", async () => {
    const {sender, request, writes, lines} = setup({baseFee: parseGwei("6")});
    const outcome = await sender.send(request);
    expect(outcome.status).toBe("gas_above_cap");
    expect(writes).toHaveLength(0);
    expect(lines.at(-1)).toMatchObject({event: "gas_above_cap"});
  });

  it("sends nothing when the simulation reverts, and logs why", async () => {
    const revert = new ContractFunctionRevertedError({
      abi: [],
      functionName: "liquidate",
      message: "AccountHealthy",
    });
    const {sender, request, writes, lines} = setup({simulate: () => Promise.reject(revert)});
    const outcome = await sender.send(request);
    expect(outcome.status).toBe("skipped");
    expect(writes).toHaveLength(0);
    expect(lines.at(-1)).toMatchObject({event: "skipped", action: "price_pushed"});
  });

  it("sends nothing when the simulated result says it is not needed", async () => {
    const {sender, request, writes} = setup({simulate: () => Promise.resolve({result: false})});
    const outcome = await sender.send({...request, accept: (r) => r === true});
    expect(outcome.status).toBe("not_needed");
    expect(writes).toHaveLength(0);
  });

  it("re-reads the nonce after a nonce error and tries once more", async () => {
    const {sender, request, writes, lines, nonceReads} = setup({
      failWrites: [new Error("nonce too low: next nonce 9")],
      pendingNonce: 9,
    });
    const outcome = await sender.send(request);
    expect(outcome.status).toBe("confirmed");
    expect(writes).toHaveLength(1);
    expect(nonceReads()).toBe(2);
    expect(lines.some((l) => l.event === "nonce_reset")).toBe(true);
  });

  it("gives up after a second nonce error", async () => {
    const {sender, request, writes} = setup({
      failWrites: [new Error("nonce too low"), new Error("nonce too low")],
    });
    await expect(sender.send(request)).rejects.toThrow(/nonce/);
    expect(writes).toHaveLength(0);
  });

  it("only logs what it would send in a dry run", async () => {
    const {sender, request, writes, lines} = setup({}, true);
    const outcome = await sender.send(request);
    expect(outcome.status).toBe("dry_run");
    expect(writes).toHaveLength(0);
    expect(lines.at(-1)).toMatchObject({event: "would_send", function: "update"});
  });
});
