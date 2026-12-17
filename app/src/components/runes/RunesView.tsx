"use client";

import { useSearchParams } from "next/navigation";
import { usePageWalletNetwork } from "@/hooks/usePageWalletNetwork";
import { useRuneNetworks } from "@/hooks/useRunes";
import type { NetworkKey } from "@/lib/network";
import {
  RUNE_NETWORK_KEYS,
  RUNE_WALLET_PURPOSE,
  runeNetworkFor,
  runeNetworkName,
} from "@/lib/runes";
import { AppLink as Link } from "@/components/AppLink";
import ui from "../ui.module.css";
import { EtchForm } from "./EtchForm";
import { MintBoard } from "./MintBoard";
import { RuneDetail } from "./RuneDetail";

/** A rune id as a link gives it, or null when it is not a whole number. */
export function runeIdOf(param: string | null): bigint | null {
  return param !== null && /^\d{1,30}$/.test(param) ? BigInt(param) : null;
}

/** Points the network banner at `network`, the open rune's test network. */
function RuneWalletNetwork({ network }: { network: NetworkKey }) {
  usePageWalletNetwork(network, runeNetworkName(network), RUNE_WALLET_PURPOSE);
  return null;
}

/**
 * The mint board and the etch form. The page is built with them, so they are in place before the
 * link is read and nothing moves when it names no rune.
 */
export function RunesHome() {
  const networks = useRuneNetworks();
  return (
    <>
      <p className={ui.hint}>
        Runes are etched and minted on {RUNE_NETWORK_KEYS.map(runeNetworkName).join(" and ")}, with
        test tokens of no value. Times are in UTC.
      </p>
      <MintBoard networks={networks} />
      <EtchForm networks={networks} />
    </>
  );
}

/**
 * The Runes page below its headline: the mint board and the etch form, or with `?rune=<id>` (and
 * a demo network's `chain`) that rune's own page.
 */
export function RunesView() {
  const params = useSearchParams();
  const runeParam = params.get("rune");
  const id = runeIdOf(runeParam);
  // The open rune's page also reads the connected wallet's mints of it.
  const networks = useRuneNetworks(id);
  if (runeParam === null) return <RunesHome />;
  const network = runeNetworkFor(params.get("chain"));
  const state = networks.find((n) => n.network === network);
  if (id === null || !state) {
    return (
      <section aria-labelledby="rune-title" className={ui.section}>
        <RuneWalletNetwork network={network ?? RUNE_NETWORK_KEYS[0]!} />
        <h2 id="rune-title">Rune not found</h2>
        <p className={ui.empty}>
          This link does not name a rune on a network the Runes page serves.
        </p>
        <p>
          <Link href="/runes/">Back to the mint board</Link>
        </p>
      </section>
    );
  }
  return (
    <>
      <RuneWalletNetwork network={state.network} />
      <RuneDetail state={state} id={id} />
    </>
  );
}
