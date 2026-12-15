import type {Address} from "viem";
import {runeLauncherAbi} from "../abi/index.js";
import {DEMO_PRICE_CHAIN_IDS} from "../chain.js";
import type {KeeperContext} from "../context.js";
import {classify, describeError} from "../retry.js";

/** The launcher's Status enum, in order. */
export const RUNE_STATUS = {minting: 0, mintedOut: 1, sealed: 2, open: 3, failed: 4} as const;

/** The chains where the keeper moves runes on: the testnets, the only chains with a launcher. */
export const RUNE_CHAIN_IDS: readonly number[] = DEMO_PRICE_CHAIN_IDS;

/** What the keeper remembers about one chain's runes between passes. */
export interface RuneState {
  /** Runes whose market is open or whose mint failed: nothing more is ever due on them. */
  settled: Set<bigint>;
  /** The last refusal seen for each rune's due step, logged once until it changes. */
  waiting: Map<bigint, string>;
}

export function newRuneState(): RuneState {
  return {settled: new Set(), waiting: new Map()};
}

export interface RuneSummary {
  sealed: bigint[];
  opened: bigint[];
}

/** What is due on a rune with `status` at chain time `now`, if anything. */
export function runeStepDue(status: number, opensAt: bigint, now: bigint): "seal" | "openMarket" | null {
  if (status === RUNE_STATUS.mintedOut) return "seal";
  if (status === RUNE_STATUS.sealed && now >= opensAt) return "openMarket";
  return null;
}

/**
 * Seals every minted-out rune and opens the market of every sealed rune once the market factory
 * takes it, from the keeper's own account. Both are calls anyone may make; each is simulated
 * first, and a rune whose step the chain still refuses (the pool's price history not long enough
 * yet, say) is skipped quietly, its reason logged once. Testnets only.
 */
export async function advanceRunes(
  ctx: KeeperContext,
  launcher: Address,
  state: RuneState,
  now: bigint,
): Promise<RuneSummary> {
  if (!RUNE_CHAIN_IDS.includes(ctx.config.chainId)) {
    throw new Error(`Rune steps run only on the testnets; refused on chain ${ctx.config.chainId}`);
  }
  const {publicClient} = ctx;
  const count = await ctx.read(() =>
    publicClient.readContract({address: launcher, abi: runeLauncherAbi, functionName: "runeCount"}),
  );
  const ids: bigint[] = [];
  for (let id = 1n; id <= count; id++) if (!state.settled.has(id)) ids.push(id);
  const statuses = await ctx.read(() =>
    Promise.all(
      ids.map((id) =>
        publicClient.readContract({address: launcher, abi: runeLauncherAbi, functionName: "status", args: [id]}),
      ),
    ),
  );

  const summary: RuneSummary = {sealed: [], opened: []};
  for (const [i, id] of ids.entries()) {
    const [status, opensAt] = statuses[i]!;
    if (status === RUNE_STATUS.open || status === RUNE_STATUS.failed) {
      state.settled.add(id);
      state.waiting.delete(id);
      continue;
    }
    const step = runeStepDue(status, opensAt, now);
    if (step === null) continue;

    // Simulated here first, so a step the chain still refuses is skipped without a log line on
    // every pass.
    try {
      await ctx.read(() =>
        publicClient.simulateContract({
          address: launcher,
          abi: runeLauncherAbi,
          functionName: step,
          args: [id],
          account: ctx.sender.account,
        }),
      );
    } catch (err) {
      if (classify(err) !== "revert") throw err;
      const reason = describeError(err);
      if (state.waiting.get(id) !== reason) {
        state.waiting.set(id, reason);
        ctx.log.info("rune_waiting", {launcher, runeId: id, step, reason});
      }
      continue;
    }
    state.waiting.delete(id);

    const outcome = await ctx.sender.send({
      address: launcher,
      abi: runeLauncherAbi,
      functionName: step,
      args: [id],
      action: step === "seal" ? "rune_sealed" : "rune_market_opened",
      fields: {launcher, runeId: id},
    });
    if (outcome.status !== "confirmed") continue;
    if (step === "seal") summary.sealed.push(id);
    else {
      summary.opened.push(id);
      state.settled.add(id);
    }
  }
  return summary;
}
