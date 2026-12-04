/**
 * Reads a market's vault from the chain: its capital, insurance, share value and the withdrawal
 * timing, plus one account's shares and request. Nothing here needs the indexer.
 */
import type { Address, PublicClient } from "viem";
import { marketFactoryAbi, perpMarketAbi, poolTwapAdapterAbi } from "@/generated/abis";
import type { PriceStatus } from "./indexer";
import { listMarkets, priceStatusOf, type MarketInfo } from "./markets";
import { windDownFrom } from "./windDown";

const WAD = 10n ** 18n;

export interface VaultFigures {
  /** False once a later market replaced this one on the same pool. */
  active: boolean;
  priceStatus: PriceStatus;
  /** Creator stake plus liquidity: the capital that backs the skew. */
  backing: bigint;
  creatorStake: bigint;
  /** USDC owned by liquidity providers' shares. */
  lpAssets: bigint;
  totalShares: bigint;
  /** Liquidity value used to price new shares. */
  navForDeposit: bigint;
  /** Liquidity value used to redeem shares. */
  navForWithdrawal: bigint;
  /** Liquidity that can leave now without leaving the skew unbacked. */
  freeCapital: bigint;
  insurance: bigint;
  insuranceTarget: bigint;
  /** Traders' net unrealized profit at the mark. */
  traderClaims: bigint;
  /** Share of a winner's profit paid now, 1e18 = in full. */
  haircutRatio: bigint;
  vaultIncome: bigint;
  vaultPaid: bigint;
  /** Seconds from a withdrawal request until it can be taken. */
  cooldown: bigint;
  /** Seconds a matured request stays open. */
  window: bigint;
  /**
   * When anyone may close the positions left (UTC seconds), or null while the market is not
   * winding down. A winding-down market is close-only.
   */
  windDownOpensAt: bigint | null;
}

export interface WithdrawalRequest {
  shares: bigint;
  /** UTC seconds. */
  availableAt: bigint;
  closesAt: bigint;
}

export interface VaultAccount {
  shares: bigint;
  /** Shares at the withdrawal value per share, in USDC. */
  value: bigint;
  /** An account with margin or a position here cannot provide liquidity. */
  margin: bigint;
  size: bigint;
  request: WithdrawalRequest | null;
  /** True when this account's shares were written off after the vault's liquidity hit zero. */
  writtenOff: boolean;
}

export interface VaultState {
  info: MarketInfo;
  figures: VaultFigures;
  account: VaultAccount | null;
}

export type VaultRow =
  | { ok: true; info: MarketInfo; figures: VaultFigures }
  | { ok: false; address: Address; index: number };

export async function readVaultFigures(
  client: PublicClient,
  factory: Address,
  info: MarketInfo,
): Promise<VaultFigures> {
  const market = { address: info.address, abi: perpMarketAbi } as const;
  const [
    current,
    status,
    creatorStake,
    lpAssets,
    totalShares,
    navForDeposit,
    navForWithdrawal,
    freeCapital,
    insurance,
    insuranceTarget,
    traderClaims,
    haircutRatio,
    vaultIncome,
    vaultPaid,
    cooldown,
    window,
    windDownOpensAt,
  ] = await Promise.all([
    client.readContract({
      address: factory,
      abi: marketFactoryAbi,
      functionName: "marketOf",
      args: [info.pool],
    }),
    client.readContract({ address: info.adapter, abi: poolTwapAdapterAbi, functionName: "status" }),
    client.readContract({ ...market, functionName: "creatorStake" }),
    client.readContract({ ...market, functionName: "lpAssets" }),
    client.readContract({ ...market, functionName: "totalShares" }),
    client.readContract({ ...market, functionName: "navForDeposit" }),
    client.readContract({ ...market, functionName: "navForWithdrawal" }),
    client.readContract({ ...market, functionName: "freeCapital" }),
    client.readContract({ ...market, functionName: "insurance" }),
    client.readContract({ ...market, functionName: "insuranceTarget" }),
    client.readContract({ ...market, functionName: "traderClaims" }),
    client.readContract({ ...market, functionName: "haircutRatio" }),
    client.readContract({ ...market, functionName: "vaultIncome" }),
    client.readContract({ ...market, functionName: "vaultPaid" }),
    client.readContract({ ...market, functionName: "WITHDRAWAL_COOLDOWN" }),
    client.readContract({ ...market, functionName: "WITHDRAWAL_WINDOW" }),
    client.readContract({ ...market, functionName: "closeExpiredOpensAt" }),
  ]);
  return {
    active: current.toLowerCase() === info.address.toLowerCase(),
    priceStatus: priceStatusOf(status),
    backing: creatorStake + lpAssets,
    creatorStake,
    lpAssets,
    totalShares,
    navForDeposit,
    navForWithdrawal,
    freeCapital,
    insurance,
    insuranceTarget,
    traderClaims,
    haircutRatio,
    vaultIncome,
    vaultPaid,
    cooldown,
    window,
    windDownOpensAt: windDownFrom(windDownOpensAt),
  };
}

async function readVaultAccount(
  client: PublicClient,
  info: MarketInfo,
  figures: VaultFigures,
  account: Address,
): Promise<VaultAccount> {
  const market = { address: info.address, abi: perpMarketAbi } as const;
  const [shares, [requestShares, availableAt], margin, [size]] = await Promise.all([
    client.readContract({ ...market, functionName: "sharesOf", args: [account] }),
    client.readContract({ ...market, functionName: "withdrawalRequest", args: [account] }),
    client.readContract({ ...market, functionName: "margin", args: [account] }),
    client.readContract({ ...market, functionName: "positions", args: [account] }),
  ]);
  return {
    shares,
    value: sharesValue(shares, figures),
    margin,
    size,
    ...heldShares(shares, requestShares, availableAt, figures.window),
  };
}

/**
 * An account's withdrawal request as it stands against the shares it holds. A request is never
 * for more than the shares held, and a full withdrawal deletes it, so a request left with no
 * shares means they were written off: the market reads them as zero and the request redeems
 * nothing, so it is dropped.
 */
export function heldShares(
  shares: bigint,
  requestShares: bigint,
  availableAt: bigint,
  window: bigint,
): { request: WithdrawalRequest | null; writtenOff: boolean } {
  if (requestShares === 0n) return { request: null, writtenOff: false };
  if (shares === 0n) return { request: null, writtenOff: true };
  return {
    request: { shares: requestShares, availableAt, closesAt: availableAt + window },
    writtenOff: false,
  };
}

/**
 * The factory's market at `address` with its vault, and `account`'s part in it when given.
 * Null when the factory never launched a market there, so no other contract is read as one.
 */
export async function readVault(
  client: PublicClient,
  factory: Address,
  address: Address,
  account?: Address,
): Promise<VaultState | null> {
  const listed = await listMarkets(client, factory);
  const entry = listed.find((m) => m.ok && m.info.address.toLowerCase() === address.toLowerCase());
  if (!entry?.ok) {
    if (listed.some((m) => !m.ok && m.address.toLowerCase() === address.toLowerCase())) {
      throw new Error("This market could not be read just now.");
    }
    return null;
  }
  const figures = await readVaultFigures(client, factory, entry.info);
  const mine = account ? await readVaultAccount(client, entry.info, figures, account) : null;
  return { info: entry.info, figures, account: mine };
}

/** Every market's vault, newest first; one that cannot be read comes back as `{ ok: false }`. */
export async function readVaults(client: PublicClient, factory: Address): Promise<VaultRow[]> {
  const listed = await listMarkets(client, factory);
  return Promise.all(
    listed.map(async (entry): Promise<VaultRow> => {
      if (!entry.ok) return entry;
      try {
        return {
          ok: true,
          info: entry.info,
          figures: await readVaultFigures(client, factory, entry.info),
        };
      } catch {
        return { ok: false, address: entry.info.address, index: entry.info.index };
      }
    }),
  );
}

/**
 * USDC per share, 1e18 = 1 USDC. Shares carry USDC's 6 decimals and the first deposit gets one
 * share per USDC, so an empty vault prices a share at exactly 1.
 */
export function shareValue(nav: bigint, totalShares: bigint): bigint {
  return totalShares === 0n ? WAD : (nav * WAD) / totalShares;
}

/** `shares` at the withdrawal value, in USDC. */
export function sharesValue(shares: bigint, figures: VaultFigures): bigint {
  return figures.totalShares === 0n
    ? 0n
    : (shares * figures.navForWithdrawal) / figures.totalShares;
}

/** Shares a deposit of `amount` would get now, as the contract rounds them; null when it would refuse. */
export function sharesForDeposit(amount: bigint, figures: VaultFigures): bigint | null {
  if (figures.totalShares === 0n || writeOffPending(figures)) return amount;
  if (figures.navForDeposit === 0n) return null;
  const shares = (amount * figures.totalShares) / figures.navForDeposit;
  return shares === 0n ? null : shares;
}

/**
 * True when the vault's liquidity is zero with shares still issued. Those shares are worth
 * nothing; the next deposit writes them off and is priced as the first, one share per USDC.
 */
export function writeOffPending(figures: Pick<VaultFigures, "lpAssets" | "totalShares">): boolean {
  return figures.lpAssets === 0n && figures.totalShares !== 0n;
}

/**
 * What withdrawing `shares` would pay now: their value at the withdrawal price, capped by the free
 * capital. A capped payout burns shares in proportion and leaves the rest queued.
 */
export function withdrawalPayout(
  shares: bigint,
  figures: VaultFigures,
): { value: bigint; payout: bigint; capped: boolean } {
  const value = sharesValue(shares, figures);
  const payout = value < figures.freeCapital ? value : figures.freeCapital;
  return { value, payout, capped: payout < value };
}

export type RequestStatus = "cooling" | "open" | "expired";

/** Where a withdrawal request stands at `now` (UTC seconds). */
export function requestStatus(request: WithdrawalRequest, now: bigint): RequestStatus {
  if (now < request.availableAt) return "cooling";
  if (now <= request.closesAt) return "open";
  return "expired";
}
