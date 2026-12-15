"use client";

import { useMarginSymbol } from "@/hooks/useMarginToken";
import { useNow } from "@/hooks/useNow";
import type { RuneNetworkState } from "@/hooks/useRunes";
import { runeNetworkName } from "@/lib/runes";
import { PreviewEmpty } from "../PreviewEmpty";
import ui from "../ui.module.css";
import { RuneCard } from "./RuneCard";
import styles from "./Runes.module.css";

function NetworkBoard({ state, titled }: { state: RuneNetworkState; titled: boolean }) {
  const now = useNow(1_000);
  const unit = useMarginSymbol(state.network);
  const chain = runeNetworkName(state.network);
  const headingId = `board-${state.network}`;
  return (
    <section aria-labelledby={titled ? headingId : undefined} className={ui.section}>
      {titled && <h3 id={headingId}>{chain}</h3>}
      {state.launcher === null ? (
        <PreviewEmpty>
          The mint board fills once the rune launcher is deployed on {chain}. Each rune will show
          its name, mint progress, mint price, time left in UTC and status.
        </PreviewEmpty>
      ) : state.runes === null ? (
        <p className={ui.hint} role="status">
          Reading the runes on {chain}…
        </p>
      ) : state.runes.length === 0 ? (
        <p className={ui.empty}>No runes etched on {chain} yet. Etch the first one below.</p>
      ) : (
        <ul className={styles.board}>
          {state.runes.map((rune) => (
            <li key={String(rune.id)}>
              <RuneCard rune={rune} network={state.network} unit={unit} now={now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Every rune network's runes, one card each, under the network's name when there are several. */
export function MintBoard({ networks }: { networks: RuneNetworkState[] }) {
  return (
    <section aria-labelledby="board-title" className={ui.section}>
      <h2 id="board-title">Mint board</h2>
      {networks.map((state) => (
        <NetworkBoard key={state.network} state={state} titled={networks.length > 1} />
      ))}
    </section>
  );
}
