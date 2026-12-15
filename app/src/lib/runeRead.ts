/**
 * Reads runes for the Runes pages and builds their transactions. The list comes from the
 * network's indexer (`/v1/runes`), or straight from the rune launcher when the network has no
 * indexer or it does not answer; what decides a write (a wallet's mints, the smallest raise, the
 * allowance) is always read from the chain.
 */
import { erc20Abi, type Address, type PublicClient } from "viem";
import { marketFactoryAbi, runeLauncherAbi } from "@/generated/abis";
import type { TxStep } from "@/hooks/useTransaction";
import type { IndexedRune } from "./indexer";
import type { NetworkKey } from "./network";
import type { Rune, RuneStatus, RuneTerms, RuneWrites } from "./runes";
import { approveTestDollar, runeLauncherWrite } from "./tx";

const ZERO = "0x0000000000000000000000000000000000000000";

/** MarketTiers.Tier.Guarded: every rune market opens on it. */
const GUARDED = 0;

/** A rune's status as the app names it, from the launcher's or the indexer's. */
function status(name: string, opensAt: bigint | null, market: Address | null): RuneStatus {
  switch (name) {
    case "mintedOut":
      return { kind: "mintedOut" };
    case "sealed":
      return { kind: "sealed", opensAt: opensAt ?? 0n };
    case "open":
      return market ? { kind: "open", market } : { kind: "mintedOut" };
    case "failed":
      return { kind: "failed" };
    default:
      return { kind: "minting" };
  }
}

/** A rune as the indexer lists it. */
export function runeFromIndexed(view: IndexedRune): Rune {
  const terms: RuneTerms = {
    amountPerMint: BigInt(view.terms.amountPerMint),
    mintCap: BigInt(view.terms.mintCap),
    mintPrice: BigInt(view.terms.mintPrice),
    mintStart: BigInt(view.terms.mintStart),
    mintEnd: BigInt(view.terms.mintEnd),
    premineBps: BigInt(view.terms.premineBps),
    walletCap: BigInt(view.terms.maxMintsPerWallet),
  };
  return {
    id: BigInt(view.id),
    name: view.name,
    symbol: view.symbol,
    etcher: view.etcher,
    terms,
    mints: BigInt(view.mints),
    status: status(view.status, view.opensAt === null ? null : BigInt(view.opensAt), view.market),
  };
}

/** The launcher's Status enum, in order. */
const STATUS_NAMES = ["minting", "mintedOut", "sealed", "open", "failed"] as const;

/** Runes read from the launcher itself, newest first, at most `limit`. */
export async function readRunesFromChain(
  client: PublicClient,
  launcher: Address,
  limit = 50,
): Promise<Rune[]> {
  const contract = { address: launcher, abi: runeLauncherAbi } as const;
  const count = await client.readContract({ ...contract, functionName: "runeCount" });
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < limit; id--) ids.push(id);
  return Promise.all(
    ids.map(async (id) => {
      const [r, [s, opensAt]] = await Promise.all([
        client.readContract({ ...contract, functionName: "rune", args: [id] }),
        client.readContract({ ...contract, functionName: "status", args: [id] }),
      ]);
      // The name and symbol are the rune token's own, as etched.
      const [name, symbol] = await Promise.all([
        client.readContract({ address: r.token, abi: erc20Abi, functionName: "name" }),
        client.readContract({ address: r.token, abi: erc20Abi, functionName: "symbol" }),
      ]);
      return {
        id,
        name,
        symbol,
        etcher: r.etcher,
        terms: {
          amountPerMint: r.terms.amountPerMint,
          mintCap: r.terms.mintCap,
          mintPrice: r.terms.mintPrice,
          mintStart: r.terms.mintStart,
          mintEnd: r.terms.mintEnd,
          premineBps: BigInt(r.terms.premineBps),
          walletCap: r.terms.maxMintsPerWallet,
        },
        mints: r.minted,
        status: status(STATUS_NAMES[s] ?? "minting", opensAt, r.market === ZERO ? null : r.market),
      } satisfies Rune;
    }),
  );
}

/** Mints `account` has made of rune `id`. */
export function readWalletMints(
  client: PublicClient,
  launcher: Address,
  id: bigint,
  account: Address,
): Promise<bigint> {
  return client.readContract({
    address: launcher,
    abi: runeLauncherAbi,
    functionName: "mintsOf",
    args: [id, account],
  });
}

/** The dollars a probe raise puts into the pool, above the stake: 100,000 of them. */
const PROBE_BUDGET = 100_000_000_000n;

/**
 * The smallest raise the launcher takes, in margin-token units: the Guarded tier's creator stake,
 * plus enough in the pool that moving its price 2% costs the tier's minimum. The cost grows in
 * step with the dollars in the pool, so one probe of the launcher's own seed plan gives it, for
 * whichever way round the rune's token lands; 1% is kept to spare for rounding. The etch is
 * simulated before it is sent, so a raise just under the line is refused with the launcher's
 * own figures.
 */
export async function readMinRaise(
  client: PublicClient,
  launcher: Address,
  factory: Address,
): Promise<bigint> {
  const params = await client.readContract({
    address: factory,
    abi: marketFactoryAbi,
    functionName: "tierParams",
    args: [GUARDED],
  });
  const stake = params.minCreatorStake;
  const mintPrice = 1_000_000n;
  const terms = {
    amountPerMint: 10n ** 18n,
    mintPrice,
    mintCap: (stake + PROBE_BUDGET) / mintPrice,
    mintStart: 0n,
    mintEnd: 1n,
    premineBps: 0,
    maxMintsPerWallet: 0n,
  };
  const plans = await Promise.all(
    [true, false].map((usdcIsToken1) =>
      client.readContract({
        address: launcher,
        abi: runeLauncherAbi,
        functionName: "seedPlan",
        args: [terms, usdcIsToken1],
      }),
    ),
  );
  const cheapest = plans.reduce(
    (low, p) => (p.moveCost < low ? p.moveCost : low),
    plans[0]!.moveCost,
  );
  if (cheapest === 0n) return stake + PROBE_BUDGET;
  const budget = (params.minMoveCost * PROBE_BUDGET + cheapest - 1n) / cheapest;
  const spared = (budget * 101n) / 100n;
  // Up to a whole margin-token unit (six decimals).
  return ((stake + spared + 999_999n) / 1_000_000n) * 1_000_000n;
}

/**
 * The transactions behind the rune buttons on `network`, from the connected wallet. A mint first
 * lets the launcher take its cost in `testDollar`, unless it already may.
 */
export function runeWrites(
  network: NetworkKey,
  client: PublicClient,
  launcher: Address,
  testDollar: Address,
  account: Address | undefined,
): RuneWrites {
  const call = (
    label: string,
    fn: Parameters<typeof runeLauncherWrite>[2],
    args: readonly unknown[],
  ): TxStep => ({
    label,
    send: () => runeLauncherWrite(network, launcher, fn, args),
  });
  return {
    etch: (input) => [
      call(`Etch ${input.name}`, "etch", [
        input.name,
        input.symbol,
        {
          amountPerMint: input.terms.amountPerMint,
          mintPrice: input.terms.mintPrice,
          mintCap: input.terms.mintCap,
          mintStart: input.terms.mintStart,
          mintEnd: input.terms.mintEnd,
          premineBps: Number(input.terms.premineBps),
          maxMintsPerWallet: input.terms.walletCap,
        },
      ]),
    ],
    mint: (rune, count) => {
      const cost = count * rune.terms.mintPrice;
      const allowed = async () =>
        account !== undefined &&
        (await client.readContract({
          address: testDollar,
          abi: erc20Abi,
          functionName: "allowance",
          args: [account, launcher],
        })) >= cost;
      return [
        {
          label: "Allow the mint payment",
          send: () => approveTestDollar(network, testDollar, launcher, cost),
          done: allowed,
        },
        call(`Mint ${rune.symbol}`, "mint", [rune.id, count]),
      ];
    },
    seal: (rune) => [call(`Seal ${rune.name}`, "seal", [rune.id])],
    openMarket: (rune) => [call(`Open the ${rune.symbol} market`, "openMarket", [rune.id])],
    refund: (rune) => [call(`Refund ${rune.symbol}`, "refund", [rune.id])],
    claimCreatorFees: (rune) => [call("Claim creator fees", "claimCreatorFees", [rune.id])],
  };
}
