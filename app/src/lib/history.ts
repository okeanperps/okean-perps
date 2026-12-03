/**
 * One line per history event. Fields are read by the names the contracts' events use; a field
 * that is missing leaves its part out instead of guessing.
 */
import { formatPrice, formatSignedUsdc, formatSize, formatUsdc, formatUtc } from "./format";
import type { AccountEvent, AccountEventType } from "./indexer";

export const EVENT_LABEL: Record<AccountEventType, string> = {
  trade: "Trade",
  liquidation: "Liquidation",
  funding: "Funding",
  marginDeposit: "Margin added",
  marginWithdraw: "Margin withdrawn",
  lpDeposit: "Vault deposit",
  lpWithdrawRequest: "Vault withdrawal requested",
  lpWithdraw: "Vault withdrawal",
  haircut: "Haircut on profit",
  badDebt: "Bad debt",
};

function int(data: AccountEvent["data"], key: string): bigint | null {
  const value = data[key];
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  return null;
}

function abs(value: bigint) {
  return value < 0n ? -value : value;
}

export function describeEvent(event: AccountEvent): string {
  const d = event.data;
  const parts: string[] = [];
  switch (event.type) {
    case "trade": {
      const size = int(d, "sizeDelta");
      const fill = int(d, "fillPrice");
      const pnl = int(d, "realizedPnl");
      if (size !== null) parts.push(`${size > 0n ? "Bought" : "Sold"} ${formatSize(abs(size))}`);
      if (fill !== null) parts.push(`at ${formatPrice(fill)}`);
      if (pnl !== null && pnl !== 0n) parts.push(`PnL ${formatSignedUsdc(pnl)} USDC`);
      break;
    }
    case "liquidation": {
      const closed = int(d, "sizeClosed");
      const left = int(d, "sizeLeft");
      const price = int(d, "price");
      if (closed !== null) parts.push(`${formatSize(abs(closed))} closed`);
      if (price !== null) parts.push(`at ${formatPrice(price)}`);
      if (left !== null) parts.push(left === 0n ? "in full" : `${formatSize(abs(left))} left`);
      break;
    }
    case "funding": {
      const owed = int(d, "owed");
      if (owed !== null) {
        parts.push(
          owed > 0n ? `Paid ${formatUsdc(owed)} USDC` : `Received ${formatUsdc(-owed)} USDC`,
        );
      }
      break;
    }
    case "lpWithdrawRequest": {
      const at = int(d, "availableAt");
      if (at !== null) parts.push(`opens ${formatUtc(at)}`);
      break;
    }
    case "haircut": {
      const owed = int(d, "owed");
      const paid = int(d, "paid");
      if (owed !== null && paid !== null) {
        parts.push(`${formatUsdc(paid)} of ${formatUsdc(owed)} USDC paid`);
      }
      break;
    }
    default: {
      const amount = int(d, "amount");
      if (amount !== null) parts.push(`${formatUsdc(amount)} USDC`);
    }
  }
  return parts.join(" ");
}
