import {describe, expect, it} from "vitest";
import {fundingUseful} from "../../src/actions/funding.js";
import {priceDue} from "../../src/actions/price.js";

const base = {
  now: 10_000n,
  lastUpdatedAt: 10_000n,
  minUpdateInterval: 30n,
  hasOpenInterest: false,
  activeAge: 60n,
  idleAge: 300n,
};

describe("priceDue", () => {
  it("waits for the adapter's minimum interval", () => {
    expect(priceDue({...base, now: 10_029n, activeAge: 1n, hasOpenInterest: true})).toBe(false);
    expect(priceDue({...base, now: 10_030n, activeAge: 1n, hasOpenInterest: true})).toBe(true);
  });

  it("pushes active markets at the active age", () => {
    expect(priceDue({...base, now: 10_059n, hasOpenInterest: true})).toBe(false);
    expect(priceDue({...base, now: 10_060n, hasOpenInterest: true})).toBe(true);
  });

  it("pushes idle markets at the idle age", () => {
    expect(priceDue({...base, now: 10_299n})).toBe(false);
    expect(priceDue({...base, now: 10_300n})).toBe(true);
  });
});

describe("fundingUseful", () => {
  it("settles once the debt reaches the share of margin", () => {
    expect(fundingUseful(199n, 1000n, 2000n)).toBe(false);
    expect(fundingUseful(200n, 1000n, 2000n)).toBe(true);
  });

  it("settles any debt on an account with no margin left", () => {
    expect(fundingUseful(1n, 0n, 2000n)).toBe(true);
  });

  it("leaves credits and zero debts alone, and can be turned off", () => {
    expect(fundingUseful(0n, 1000n, 2000n)).toBe(false);
    expect(fundingUseful(-500n, 1000n, 2000n)).toBe(false);
    expect(fundingUseful(900n, 1000n, 0n)).toBe(false);
  });
});
