import type { PriceStatus, Tier } from "@/lib/indexer";
import { Pill } from "./Pill";

const TIER_LABEL: Record<Tier, string> = { guarded: "Guarded", standard: "Standard" };

export function TierPill({ tier }: { tier: Tier }) {
  return <Pill>{TIER_LABEL[tier]}</Pill>;
}

const STATUS: Record<PriceStatus, { label: string; tone: "accent" | "warn" | "short" }> = {
  live: { label: "Live", tone: "accent" },
  closeOnly: { label: "Close only", tone: "warn" },
  paused: { label: "Paused", tone: "short" },
};

export function PriceStatusPill({ status }: { status: PriceStatus }) {
  const { label, tone } = STATUS[status];
  return <Pill tone={tone}>{label}</Pill>;
}
