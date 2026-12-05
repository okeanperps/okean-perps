import { beforeEach, describe, expect, it } from "vitest";
import { describeEvent, EVENT_LABEL } from "@/lib/history";
import type { AccountEvent } from "@/lib/indexer";
import { randomAddress, marginTokenRead } from "./fixtures";

function event(type: AccountEvent["type"], data: AccountEvent["data"]): AccountEvent {
  return {
    block: 1,
    time: 1_796_306_700,
    tx: `0x${"ab".repeat(32)}`,
    logIndex: 0,
    market: randomAddress(),
    type,
    data,
  };
}

// The margin token as the factory names it on testnet, as the page reads it.
beforeEach(() => {
  marginTokenRead("USDC");
});

describe("describeEvent", () => {
  it("describes trades by side, size, price and PnL", () => {
    expect(
      describeEvent(
        event("trade", {
          sizeDelta: "-2500000000000000000",
          fillPrice: "1250000000000000000",
          realizedPnl: "-4100000",
        }),
      ),
    ).toBe("Sold 2.5000 at 1.2500 PnL −4.10 USDC");
    expect(
      describeEvent(event("trade", { sizeDelta: "1000000000000000000", realizedPnl: "0" })),
    ).toBe("Bought 1.0000");
  });

  it("describes partial and full liquidations", () => {
    expect(
      describeEvent(
        event("liquidation", {
          sizeClosed: "1000000000000000000",
          sizeLeft: "3000000000000000000",
          price: "900000000000000000",
        }),
      ),
    ).toBe("1.0000 closed at 0.90000 3.0000 left");
    expect(describeEvent(event("liquidation", { sizeClosed: "-1", sizeLeft: "0" }))).toBe(
      "0.0000 closed in full",
    );
  });

  it("describes funding in both directions", () => {
    expect(describeEvent(event("funding", { owed: "1500000" }))).toBe("Paid 1.50 USDC");
    expect(describeEvent(event("funding", { owed: "-250000" }))).toBe("Received 0.25 USDC");
  });

  it("describes amounts, requests and haircuts", () => {
    expect(describeEvent(event("marginDeposit", { amount: "100000000" }))).toBe("100.00 USDC");
    expect(
      describeEvent(event("lpWithdrawRequest", { shares: "1", availableAt: 1_796_306_700 })),
    ).toBe("opens 2026-12-03 14:05 UTC");
    expect(describeEvent(event("haircut", { owed: "10000000", paid: "8000000" }))).toBe(
      "8.00 of 10.00 USDC paid",
    );
  });

  it("leaves out fields that are missing or malformed", () => {
    expect(describeEvent(event("marginWithdraw", {}))).toBe("");
    expect(describeEvent(event("trade", { sizeDelta: "not a number" }))).toBe("");
  });

  it("labels every event type", () => {
    expect(Object.keys(EVENT_LABEL)).toHaveLength(10);
  });
});
