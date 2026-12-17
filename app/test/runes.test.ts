import { describe, expect, it } from "vitest";
import {
  checkEtch,
  isRuneName,
  isRuneSymbol,
  mintProgressBps,
  mintsAllowed,
  normalizeRuneName,
  runeActions,
  runeBadge,
  runeNameChecks,
  runeNameKey,
  runeNameProblem,
  runeRaise,
  startingMintCap,
  type EtchFields,
  type Rune,
  type RuneTerms,
} from "@/lib/runes";
import { randomAddress, USDC, WAD } from "./fixtures";
// The SDK's own copy of these cases, each checked against the contracts' RuneNames.
import cases from "./fixtures/rune-names.json";

const ok = (name: string, taken: boolean | null = null) =>
  Object.fromEntries(runeNameChecks(name, taken).map((c) => [c.rule, c.ok]));

describe("rune names", () => {
  it("takes capitals with single spacers between words", () => {
    expect(ok("UNCOMMON•GOODS")).toEqual({
      letters: true,
      spacers: true,
      length: true,
      taken: null,
    });
    expect(isRuneName("UNCOMMON•GOODS")).toBe(true);
    expect(isRuneName("Z")).toBe(true);
  });

  it("turns typed small letters into capitals and a point or middle dot into a spacer", () => {
    expect(normalizeRuneName("uncommon.goods")).toBe("UNCOMMON•GOODS");
    expect(normalizeRuneName("dog·go")).toBe("DOG•GO");
    expect(isRuneName("uncommon.goods")).toBe(true);
  });

  it("refuses anything but the letters A to Z", () => {
    for (const name of ["DOG1", "DOG GO", "DÖG", "DOG-GO", "DOG_GO"]) {
      expect(ok(name).letters).toBe(false);
      expect(isRuneName(name)).toBe(false);
    }
  });

  it("refuses a spacer first, last or two in a row", () => {
    for (const name of ["•DOG", "DOG•", "DOG••GO"]) {
      expect(ok(name).spacers).toBe(false);
      expect(isRuneName(name)).toBe(false);
    }
    expect(ok("•").letters).toBe(false);
  });

  it("allows 26 letters at most, not counting spacers", () => {
    const max = "A".repeat(26);
    expect(ok(max).length).toBe(true);
    expect(ok(`${"A".repeat(13)}•${"A".repeat(13)}`).length).toBe(true);
    expect(ok(`${max}A`).length).toBe(false);
    expect(isRuneName(`${max}A`)).toBe(false);
    expect(runeNameChecks(max, null).find((c) => c.rule === "length")!.text).toContain("26 so far");
  });

  it("checks nothing before a name is typed, and taken only once it is known", () => {
    expect(ok("")).toEqual({ letters: null, spacers: null, length: null, taken: null });
    expect(isRuneName("")).toBe(false);
    expect(ok("DOG", true).taken).toBe(false);
    expect(ok("DOG", false).taken).toBe(true);
  });

  it("counts two names with the same letters as one rune, however spaced", () => {
    expect(runeNameKey("UNCOMMON•GOODS")).toBe("UNCOMMONGOODS");
    expect(runeNameKey("un.common.goods")).toBe(runeNameKey("UNCOMMONGOODS"));
  });

  it("takes a symbol of 1 to 6 characters with no control characters, as the launcher does", () => {
    expect(isRuneSymbol("goods")).toBe(true);
    expect(isRuneSymbol("A1")).toBe(true);
    expect(isRuneSymbol("GO-OD")).toBe(true);
    expect(isRuneSymbol("ABCDEF")).toBe(true);
    expect(isRuneSymbol("")).toBe(false);
    expect(isRuneSymbol("ABCDEFG")).toBe(false);
    expect(isRuneSymbol("A\tB")).toBe(false);
  });

  it("decides the cases the SDK shares as the launcher's RuneNames does", () => {
    for (const c of cases.names) {
      expect(runeNameProblem(c.name), c.name).toBe(c.ok ? null : c.problem);
      // A name typed as the launcher takes it passes the form's checks the same way.
      if (normalizeRuneName(c.name) === c.name) expect(isRuneName(c.name), c.name).toBe(c.ok);
      if (c.ok) expect(runeNameKey(c.name)).toBe(c.key);
    }
    // The form trims and capitalises a symbol; every case is checked as typed, already so.
    for (const c of cases.symbols) {
      if (c.symbol === c.symbol.trim().toUpperCase())
        expect(isRuneSymbol(c.symbol), c.symbol).toBe(c.ok);
    }
  });
});

const FIELDS: EtchFields = {
  name: "uncommon.goods",
  symbol: "goods",
  amountPerMint: "1000",
  mintCap: "10000",
  mintPrice: "1.5",
  startsInHours: "1",
  lastsHours: "24",
  preminePercent: "2.5",
  walletCap: "10",
};
const NOW = 1_800_000_000n;

describe("etching", () => {
  it("builds the terms etch takes, with times in seconds from now and the premine in bps", () => {
    const check = checkEtch(FIELDS, NOW, null, "tUSDG");
    expect(check).toEqual({
      ok: true,
      input: {
        name: "UNCOMMON•GOODS",
        symbol: "GOODS",
        terms: {
          amountPerMint: 1000n * WAD,
          mintCap: 10_000n,
          mintPrice: 1_500_000n,
          mintStart: NOW + 3_600n,
          mintEnd: NOW + 3_600n + 86_400n,
          premineBps: 250n,
          walletCap: 10n,
        },
      },
      raise: 15_000n * USDC,
    });
  });

  it("takes a blank or zero premine as none", () => {
    for (const preminePercent of ["", "0", "0.00"]) {
      const check = checkEtch({ ...FIELDS, preminePercent }, NOW, null, "tUSDG");
      expect(check.ok && check.input.terms.premineBps).toBe(0n);
    }
  });

  it("says what is wrong with each field", () => {
    const check = checkEtch(
      {
        ...FIELDS,
        name: "DOG••GO",
        symbol: "",
        mintCap: "0",
        mintPrice: "abc",
        lastsHours: "0",
        preminePercent: "100",
      },
      NOW,
      null,
      "tUSDG",
    );
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(Object.keys(check.errors).sort()).toEqual(
      ["lastsHours", "mintCap", "mintPrice", "name", "preminePercent", "symbol"].sort(),
    );
    expect(check.errors.preminePercent).toBe("Keep at most 10% of the supply.");
  });

  it("takes a premine of at most 10%, and a blank or zero wallet cap as no limit", () => {
    const at = (preminePercent: string) =>
      checkEtch({ ...FIELDS, preminePercent }, NOW, null, "tUSDG");
    const ten = at("10");
    expect(ten.ok && ten.input.terms.premineBps).toBe(1_000n);
    const over = at("10.01");
    expect(!over.ok && over.errors.preminePercent).toBe("Keep at most 10% of the supply.");
    for (const walletCap of ["", "0"]) {
      const check = checkEtch({ ...FIELDS, walletCap }, NOW, null, "tUSDG");
      expect(check.ok && check.input.terms.walletCap).toBe(0n);
    }
    const bad = checkEtch({ ...FIELDS, walletCap: "ten" }, NOW, null, "tUSDG");
    expect(!bad.ok && bad.errors.walletCap).toBe(
      "Enter a whole number of mints, or 0 for no limit.",
    );
  });

  it("refuses a wallet cap above the mint cap", () => {
    const check = checkEtch({ ...FIELDS, walletCap: "10001" }, NOW, null, "tUSDG");
    expect(!check.ok && check.errors.walletCap).toBe(
      "A wallet cannot mint more than the mint cap.",
    );
  });

  it("starts the mint cap high enough for the launcher's minimum raise", () => {
    // Before the minimum is read, and when it is already met: 10,000 mints.
    expect(startingMintCap(null, USDC)).toBe(10_000n);
    expect(startingMintCap(5_000n * USDC, USDC)).toBe(10_000n);
    // A minimum of about 21,903: enough mints, rounded up to two leading digits.
    const minRaise = 21_903_456_789n;
    expect(startingMintCap(minRaise, USDC)).toBe(22_000n);
    expect(startingMintCap(minRaise, USDC / 2n)).toBe(44_000n);
    expect(startingMintCap(minRaise, 3n * USDC)).toBe(10_000n);
    expect(startingMintCap(1_234_567n * USDC, USDC)).toBe(1_300_000n);
    for (const price of [USDC / 3n, USDC, 7n * USDC]) {
      const cap = startingMintCap(minRaise, price);
      expect(runeRaise({ mintCap: cap, mintPrice: price })).toBeGreaterThanOrEqual(minRaise);
    }
  });

  it("refuses a raise below the launcher's minimum once it is known", () => {
    expect(runeRaise({ mintCap: 10_000n, mintPrice: 1_500_000n })).toBe(15_000n * USDC);
    expect(checkEtch(FIELDS, NOW, 15_000n * USDC, "tUSDG").ok).toBe(true);
    const short = checkEtch(FIELDS, NOW, 15_000n * USDC + 1n, "tUSDG");
    expect(!short.ok && short.errors.raise).toBe(
      "The raise is below the smallest the launcher takes.",
    );
  });
});

const TERMS: RuneTerms = {
  amountPerMint: 1000n * WAD,
  mintCap: 100n,
  mintPrice: USDC,
  mintStart: NOW,
  mintEnd: NOW + 86_400n,
  premineBps: 0n,
  walletCap: 5n,
};
const etcher = randomAddress();
function rune(overrides: Partial<Rune> = {}): Rune {
  return {
    id: 1n,
    name: "UNCOMMON•GOODS",
    symbol: "GOODS",
    etcher,
    terms: TERMS,
    mints: 40n,
    status: { kind: "minting" },
    ...overrides,
  };
}

describe("rune status", () => {
  it("badges a rune minting, before and during its window, with times in UTC", () => {
    expect(runeBadge(rune(), NOW - 3_600n)).toEqual({
      label: "Minting",
      tone: "neutral",
      detail: "Opens 2027-01-15 08:00 UTC, in 1 h",
    });
    expect(runeBadge(rune(), NOW + 3_600n)).toEqual({
      label: "Minting",
      tone: "accent",
      detail: "Ends 2027-01-16 08:00 UTC, in 23 h",
    });
  });

  it("badges minted out, pool open with a countdown to the perp, perp live and failed", () => {
    expect(runeBadge(rune({ status: { kind: "mintedOut" } }), NOW).label).toBe("Minted out");
    const sealed = rune({ status: { kind: "sealed", opensAt: NOW + 90_061n } });
    expect(runeBadge(sealed, NOW)).toEqual({
      label: "Pool open",
      tone: "accent",
      detail: "Perp from 2027-01-16 09:01 UTC, in 1 d 01 h 01 m 01 s",
    });
    expect(runeBadge(sealed, NOW + 90_061n).detail).toBe("Perp market can open now");
    const live = rune({ status: { kind: "open", market: randomAddress() } });
    expect(runeBadge(live, NOW)).toMatchObject({ label: "Perp live", tone: "long" });
    expect(runeBadge(rune({ status: { kind: "failed" } }), NOW)).toMatchObject({
      label: "Failed",
      tone: "short",
      detail: "Minting ended short of the cap: refunds open",
    });
  });

  it("offers a mint only inside the window and under the cap", () => {
    expect(runeActions(rune(), NOW - 1n, null).mint).toBe(false);
    expect(runeActions(rune(), NOW, null).mint).toBe(true);
    expect(runeActions(rune(), NOW + 86_400n, null).mint).toBe(false);
    expect(runeActions(rune({ mints: 100n }), NOW, null).mint).toBe(false);
  });

  it("lets anyone seal a minted-out rune and open its market once the watch period is over", () => {
    const out = runeActions(rune({ status: { kind: "mintedOut" } }), NOW, null);
    expect(out).toEqual({
      mint: false,
      seal: true,
      openMarket: false,
      refund: false,
      claimCreatorFees: false,
    });
    const sealed = rune({ status: { kind: "sealed", opensAt: NOW + 60n } });
    expect(runeActions(sealed, NOW + 59n, null).openMarket).toBe(false);
    expect(runeActions(sealed, NOW + 60n, null).openMarket).toBe(true);
    expect(runeActions(rune({ status: { kind: "failed" } }), NOW, null).refund).toBe(true);
  });

  it("lets only the etcher claim creator fees, once the market is live", () => {
    const live = rune({ status: { kind: "open", market: randomAddress() } });
    expect(runeActions(live, NOW, etcher).claimCreatorFees).toBe(true);
    expect(runeActions(live, NOW, etcher.toLowerCase() as `0x${string}`).claimCreatorFees).toBe(
      true,
    );
    expect(runeActions(live, NOW, randomAddress()).claimCreatorFees).toBe(false);
    expect(runeActions(live, NOW, null).claimCreatorFees).toBe(false);
    expect(runeActions(rune(), NOW, etcher).claimCreatorFees).toBe(false);
  });

  it("measures mint progress and how many more mints a wallet may make", () => {
    expect(mintProgressBps(40n, 100n)).toBe(4_000n);
    expect(mintProgressBps(1n, 3n)).toBe(3_333n);
    expect(mintProgressBps(120n, 100n)).toBe(10_000n);
    expect(mintProgressBps(0n, 0n)).toBe(0n);
    expect(mintsAllowed(rune(), 0n)).toBe(5n);
    expect(mintsAllowed(rune(), 3n)).toBe(2n);
    expect(mintsAllowed(rune(), 7n)).toBe(0n);
    expect(mintsAllowed(rune({ mints: 98n }), 0n)).toBe(2n);
    // No wallet cap: only the mints left count.
    const open = rune({ mints: 90n });
    expect(mintsAllowed({ ...open, terms: { ...open.terms, walletCap: 0n } }, 50n)).toBe(10n);
  });
});

describe("rune links", () => {
  it("names a demo network's chain, and a testnet build's own network needs none", async () => {
    const { runeLink } = await import("@/lib/runes");
    expect(runeLink(3n, "elysium-testnet")).toBe("/runes/?rune=3");
    expect(runeLink(3n, "robinhood-demo")).toBe("/runes/?rune=3&chain=46630");
  });
});
