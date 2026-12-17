/**
 * Runes launches: a token etched with a name and mint terms, minted by anyone at one price, whose
 * pool opens once it mints out and whose perp market follows after the watch period. This file
 * holds the rules the pages show and check, as pure functions over what RuneLauncher reports:
 * the name rules, the terms of an etch, and what a rune's status means for each button.
 * No chain code loads here.
 */
import type { Address } from "viem";
import type { TxStep } from "@/hooks/useTransaction";
import { parseAmountInput } from "./amount";
import { formatCountdown, formatDuration, formatUtc, USDC_DECIMALS } from "./format";
import { deploymentsByNetwork } from "./contracts";
import { ALL_NETWORK_KEYS, NETWORKS, demoLink, type NetworkKey } from "./network";

/** Runes live on test networks only: a mainnet build's demo networks, a testnet build's own. */
export const RUNE_NETWORK_KEYS: readonly NetworkKey[] = ALL_NETWORK_KEYS.filter(
  (key) => NETWORKS[key].IS_TESTNET,
);

/**
 * `network`'s RuneLauncher, or null while it has none: the Runes pages then show their layout with
 * empty states and read nothing from the chain.
 */
export function runeLauncherFor(network: NetworkKey): Address | null {
  const contracts: Record<string, Address | undefined> =
    deploymentsByNetwork[network]?.contracts ?? {};
  return contracts.RuneLauncher ?? null;
}

/** How the Runes pages name a rune network: every one is a testnet, named as such. */
export function runeNetworkName(key: NetworkKey): string {
  return `${NETWORKS[key].FAMILY} testnet`;
}

/** What the Runes pages' wallet steps need, ending the network banner's sentence there. */
export const RUNE_WALLET_PURPOSE = "to etch and mint runes; the runes still show without it";

/** The rune network a link's `chain` names; with one rune network, that one when it names none. */
export function runeNetworkFor(chain: string | null): NetworkKey | null {
  const named = RUNE_NETWORK_KEYS.find((key) => String(NETWORKS[key].CHAIN_ID) === chain);
  if (named) return named;
  return chain === null && RUNE_NETWORK_KEYS.length === 1 ? RUNE_NETWORK_KEYS[0]! : null;
}

/** The page of rune `id` on `network`. */
export function runeLink(id: bigint, network: NetworkKey): string {
  return demoLink(`/runes/?rune=${id}`, network);
}

// ---------------------------------------------------------------------------------------------
// Names

/** The mark between words of a rune's name, as in UNCOMMON•GOODS. */
export const RUNE_SPACER = "•";
/** Most letters a rune's name may have; spacers do not count. */
export const RUNE_MAX_LETTERS = 26;

/** A typed name as a rune name: capitals, with a typed point or middle dot as a spacer. */
export function normalizeRuneName(input: string): string {
  return input.toUpperCase().replace(/[.·]/g, RUNE_SPACER);
}

/** A name's letters alone: two names with the same letters are the same rune, however spaced. */
export function runeNameKey(name: string): string {
  return normalizeRuneName(name).replaceAll(RUNE_SPACER, "");
}

export type NameRule = "letters" | "spacers" | "length" | "taken";

export interface NameCheck {
  rule: NameRule;
  text: string;
  /** Whether the name meets the rule; null while it cannot be told (nothing typed, not read). */
  ok: boolean | null;
}

/**
 * The checks the etch form shows for `name` as typed. `taken` is whether a rune already has its
 * letters, or null while that has not been read.
 */
export function runeNameChecks(name: string, taken: boolean | null): NameCheck[] {
  const n = normalizeRuneName(name);
  const letters = runeNameKey(n);
  const typed = n.length > 0;
  return [
    {
      rule: "letters",
      text: "Only the letters A to Z, with • between words",
      ok: typed ? /^[A-Z•]+$/.test(n) && letters.length > 0 : null,
    },
    {
      rule: "spacers",
      text: "One • at a time, only between letters",
      ok: typed
        ? !(n.startsWith(RUNE_SPACER) || n.endsWith(RUNE_SPACER) || n.includes("••"))
        : null,
    },
    {
      rule: "length",
      text: `${RUNE_MAX_LETTERS} letters at most (${letters.length} so far)`,
      ok: typed ? letters.length <= RUNE_MAX_LETTERS : null,
    },
    {
      rule: "taken",
      text: "Not taken by another rune",
      ok: typed && taken !== null ? !taken : null,
    },
  ];
}

/** Whether `name` meets every rule that can be told without the chain. */
export function isRuneName(name: string): boolean {
  return runeNameChecks(name, null).every((check) => check.rule === "taken" || check.ok === true);
}

/**
 * What the rune launcher finds wrong with `name` exactly as given, with no capitals or spacers
 * typed for it; null when it takes it. The SDK's rule, checked against the same cases.
 */
export function runeNameProblem(name: string): "empty" | "letters" | "spacers" | "length" | null {
  if (name.length === 0) return "empty";
  const letter = (c: string | undefined) => c !== undefined && c >= "A" && c <= "Z";
  let letters = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name.charAt(i);
    if (letter(c)) {
      letters++;
      continue;
    }
    if (c !== RUNE_SPACER) return "letters";
    if (!letter(name[i - 1]) || !letter(name[i + 1])) return "spacers";
  }
  if (letters === 0) return "letters";
  return letters > RUNE_MAX_LETTERS ? "length" : null;
}

/** Most characters a rune's symbol may have, as the launcher counts them. */
export const RUNE_SYMBOL_MAX = 6;

/** A typed symbol, trimmed and in capitals. */
export function normalizeRuneSymbol(input: string): string {
  return input.trim().toUpperCase();
}

/** Whether `text` has no lone surrogate, so it encodes as well-formed UTF-8. */
function wellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xdc00 && unit <= 0xdfff) return false;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    }
  }
  return true;
}

/**
 * Whether the launcher takes `symbol` (as typed, trimmed and in capitals): 1 to RUNE_SYMBOL_MAX
 * characters of well-formed text with no control characters.
 */
export function isRuneSymbol(symbol: string): boolean {
  const s = normalizeRuneSymbol(symbol);
  if (!wellFormed(s)) return false;
  const chars = [...s];
  if (chars.length === 0 || chars.length > RUNE_SYMBOL_MAX) return false;
  return chars.every((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return !(code < 0x20 || (code >= 0x7f && code <= 0x9f));
  });
}

// ---------------------------------------------------------------------------------------------
// Terms

/** Decimals of a rune's token. */
export const RUNE_TOKEN_DECIMALS = 18;

/** An etch's terms as RuneLauncher takes them. */
export interface RuneTerms {
  /** Tokens each mint gives, with RUNE_TOKEN_DECIMALS. */
  amountPerMint: bigint;
  /** How many mints there can be. */
  mintCap: bigint;
  /** What one mint costs, in margin-token units. */
  mintPrice: bigint;
  /** When minting opens and closes, unix seconds. */
  mintStart: bigint;
  mintEnd: bigint;
  /** The share of the minted supply the etcher gets at the seal, in basis points, at most 10%. */
  premineBps: bigint;
  /** Most mints one wallet can make; 0 for no limit. */
  walletCap: bigint;
}

/** Most of the minted supply an etcher may premine, in basis points: 10%. */
export const RUNE_MAX_PREMINE_BPS = 1_000n;

/** The raise a rune needs: every mint, at the mint price. */
export function runeRaise(terms: Pick<RuneTerms, "mintCap" | "mintPrice">): bigint {
  return terms.mintCap * terms.mintPrice;
}

/** The etch form's starting mint cap while the launcher's minimum raise is not read yet. */
export const RUNE_START_MINT_CAP = 10_000n;

/**
 * The mint cap the etch form starts with, so a fresh form asks for a raise the launcher takes:
 * enough mints at `mintPrice` to reach `minRaise`, rounded up to two leading digits, and never
 * fewer than RUNE_START_MINT_CAP. RUNE_START_MINT_CAP while the minimum is not read yet.
 */
export function startingMintCap(minRaise: bigint | null, mintPrice: bigint): bigint {
  if (minRaise === null || mintPrice <= 0n) return RUNE_START_MINT_CAP;
  const needed = (minRaise + mintPrice - 1n) / mintPrice;
  if (needed <= RUNE_START_MINT_CAP) return RUNE_START_MINT_CAP;
  const step = 10n ** BigInt(Math.max(needed.toString().length - 2, 0));
  return ((needed + step - 1n) / step) * step;
}

/** The etch form's fields, as typed. Times are hours from now: the form shows them in UTC. */
export interface EtchFields {
  name: string;
  symbol: string;
  amountPerMint: string;
  mintCap: string;
  mintPrice: string;
  startsInHours: string;
  lastsHours: string;
  preminePercent: string;
  walletCap: string;
}

export interface EtchInput {
  name: string;
  symbol: string;
  terms: RuneTerms;
}

export type EtchCheck =
  | { ok: true; input: EtchInput; raise: bigint }
  | { ok: false; errors: Partial<Record<keyof EtchFields | "raise", string>> };

function wholeNumber(text: string): bigint | null {
  const clean = text.trim().replace(/,/g, "");
  return /^\d+$/.test(clean) ? BigInt(clean) : null;
}

/**
 * Checks the etch form at `now` (unix seconds) and builds what `etch` takes. `minRaise` is the
 * launcher's smallest raise, or null while it has not been read; `unit` names the margin token.
 */
export function checkEtch(
  fields: EtchFields,
  now: bigint,
  minRaise: bigint | null,
  unit: string,
): EtchCheck {
  const errors: Partial<Record<keyof EtchFields | "raise", string>> = {};
  const name = normalizeRuneName(fields.name.trim());
  if (!isRuneName(name)) errors.name = "Pick a name that meets every rule below.";
  const symbol = normalizeRuneSymbol(fields.symbol);
  if (!isRuneSymbol(symbol)) {
    errors.symbol = `Use 1 to ${RUNE_SYMBOL_MAX} characters, with no control characters.`;
  }
  const amount = parseAmountInput(fields.amountPerMint, RUNE_TOKEN_DECIMALS, "Tokens");
  if (!amount.ok) errors.amountPerMint = amount.message;
  const cap = wholeNumber(fields.mintCap);
  if (cap === null || cap < 1n) errors.mintCap = "Enter a whole number of mints, 1 or more.";
  const price = parseAmountInput(fields.mintPrice, USDC_DECIMALS, unit);
  if (!price.ok) errors.mintPrice = price.message;
  const startsIn = wholeNumber(fields.startsInHours);
  if (startsIn === null) errors.startsInHours = "Enter whole hours, 0 to open at once.";
  const lasts = wholeNumber(fields.lastsHours);
  if (lasts === null || lasts < 1n) errors.lastsHours = "Enter whole hours, 1 or more.";
  // A percentage to 2 places is a whole number of basis points; blank or zero keeps nothing.
  const premineText = fields.preminePercent.trim();
  let bps = 0n;
  if (!/^0*\.?0*$/.test(premineText)) {
    const premine = parseAmountInput(premineText, 2, "Percentages");
    if (!premine.ok) errors.preminePercent = premine.message;
    else if (premine.value > RUNE_MAX_PREMINE_BPS) {
      errors.preminePercent = "Keep at most 10% of the supply.";
    } else bps = premine.value;
  }
  // Blank or zero: no limit per wallet.
  const walletCap = fields.walletCap.trim() === "" ? 0n : wholeNumber(fields.walletCap);
  if (walletCap === null) {
    errors.walletCap = "Enter a whole number of mints, or 0 for no limit.";
  } else if (cap !== null && cap >= 1n && walletCap > cap) {
    errors.walletCap = "A wallet cannot mint more than the mint cap.";
  }
  if (cap !== null && cap >= 1n && price.ok && minRaise !== null) {
    if (runeRaise({ mintCap: cap, mintPrice: price.value }) < minRaise) {
      errors.raise = "The raise is below the smallest the launcher takes.";
    }
  }
  const failed = Object.values(errors).some((e) => e !== undefined);
  if (failed || !amount.ok || !price.ok || cap === null || startsIn === null || lasts === null) {
    return { ok: false, errors };
  }
  const mintStart = now + startsIn * 3_600n;
  const terms: RuneTerms = {
    amountPerMint: amount.value,
    mintCap: cap,
    mintPrice: price.value,
    mintStart,
    mintEnd: mintStart + lasts * 3_600n,
    premineBps: bps,
    walletCap: walletCap!,
  };
  return { ok: true, input: { name, symbol, terms }, raise: runeRaise(terms) };
}

// ---------------------------------------------------------------------------------------------
// Status

/** A rune's status as RuneLauncher.status reports it. */
export type RuneStatus =
  | { kind: "minting" }
  | { kind: "mintedOut" }
  /** Its pool is open; the perp market can open from `opensAt`, after the watch period. */
  | { kind: "sealed"; opensAt: bigint }
  | { kind: "open"; market: Address }
  | { kind: "failed" };

/** A rune as RuneLauncher.rune reports it. */
export interface Rune {
  id: bigint;
  /** Its name with spacers, e.g. UNCOMMON•GOODS. */
  name: string;
  symbol: string;
  etcher: Address;
  terms: RuneTerms;
  /** Mints made so far. */
  mints: bigint;
  status: RuneStatus;
}

export type BadgeTone = "accent" | "long" | "short" | "neutral";

export interface RuneBadge {
  label: "Minting" | "Minted out" | "Pool open" | "Perp live" | "Failed";
  tone: BadgeTone;
  /** One line on what comes next, with times in UTC. */
  detail: string;
}

/** The mint board's badge for `rune` at `now` (unix seconds). */
export function runeBadge(rune: Pick<Rune, "status" | "terms">, now: bigint): RuneBadge {
  const { status, terms } = rune;
  switch (status.kind) {
    case "minting":
      return now < terms.mintStart
        ? {
            label: "Minting",
            tone: "neutral",
            detail: `Opens ${formatUtc(terms.mintStart)}, in ${formatDuration(terms.mintStart - now)}`,
          }
        : {
            label: "Minting",
            tone: "accent",
            detail: `Ends ${formatUtc(terms.mintEnd)}, in ${formatDuration(terms.mintEnd - now)}`,
          };
    case "mintedOut":
      return { label: "Minted out", tone: "accent", detail: "Ready to seal: its pool opens then" };
    case "sealed":
      return {
        label: "Pool open",
        tone: "accent",
        detail:
          now < status.opensAt
            ? `Perp from ${formatUtc(status.opensAt)}, in ${formatCountdown(status.opensAt - now)}`
            : "Perp market can open now",
      };
    case "open":
      return { label: "Perp live", tone: "long", detail: "Trade it on Markets" };
    case "failed":
      return {
        label: "Failed",
        tone: "short",
        detail: "Minting ended short of the cap: refunds open",
      };
  }
}

/** Mints made as a share of the cap, in basis points, rounded down. */
export function mintProgressBps(mints: bigint, cap: bigint): bigint {
  if (cap <= 0n) return 0n;
  return ((mints > cap ? cap : mints) * 10_000n) / cap;
}

/** What anyone, or the etcher, can do with `rune` at `now`. */
export interface RuneActions {
  mint: boolean;
  seal: boolean;
  openMarket: boolean;
  refund: boolean;
  claimCreatorFees: boolean;
}

export function runeActions(
  rune: Pick<Rune, "status" | "terms" | "mints" | "etcher">,
  now: bigint,
  account: Address | null,
): RuneActions {
  const { status, terms } = rune;
  const isEtcher = account !== null && account.toLowerCase() === rune.etcher.toLowerCase();
  return {
    mint:
      status.kind === "minting" &&
      now >= terms.mintStart &&
      now < terms.mintEnd &&
      rune.mints < terms.mintCap,
    seal: status.kind === "mintedOut",
    openMarket: status.kind === "sealed" && now >= status.opensAt,
    refund: status.kind === "failed",
    claimCreatorFees: status.kind === "open" && isEtcher,
  };
}

/**
 * The most mints a wallet that has made `walletMints` can still make: its cap less what it made,
 * and never more than the mints left.
 */
export function mintsAllowed(rune: Pick<Rune, "terms" | "mints">, walletMints: bigint): bigint {
  const left = rune.terms.mintCap - rune.mints;
  // A wallet cap of 0 is no limit: only the mints left count.
  const wallet = rune.terms.walletCap === 0n ? left : rune.terms.walletCap - walletMints;
  const most = wallet < left ? wallet : left;
  return most > 0n ? most : 0n;
}

/**
 * The transactions behind each button, for a network with a RuneLauncher. Each returns the
 * steps to run in order, such as an allowance before a mint.
 */
export interface RuneWrites {
  etch(input: EtchInput): TxStep[];
  mint(rune: Rune, count: bigint): TxStep[];
  seal(rune: Rune): TxStep[];
  openMarket(rune: Rune): TxStep[];
  refund(rune: Rune): TxStep[];
  claimCreatorFees(rune: Rune): TxStep[];
}
