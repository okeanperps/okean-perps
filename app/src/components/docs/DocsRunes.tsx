import { DEMO_NETWORK_KEYS } from "@/lib/network";
import { RUNE_MAX_LETTERS, RUNE_NETWORK_KEYS, runeNetworkName } from "@/lib/runes";
import styles from "./docs.module.css";

/** Runes launches: the name rules, the terms, and each status a rune goes through. */
export function DocsRunes() {
  const where =
    DEMO_NETWORK_KEYS.length > 0 ? (
      <>
        the demo networks (see <a href="#demo-markets">Demo markets</a>)
      </>
    ) : (
      RUNE_NETWORK_KEYS.map(runeNetworkName).join(" and ")
    );
  return (
    <>
      <p>
        A runes launch makes a token the way runes are etched. The etcher picks a name, a symbol and
        the mint terms: how many tokens each mint gives, the mint cap, the mint price, when minting
        opens and closes, a premine (the share of the supply the etcher keeps) and the most mints
        one wallet can make. Runes launches are on {where}; the Runes page lists them once the rune
        launcher is deployed there. Its times are in UTC.
      </p>
      <p>
        A name has only the letters A to Z, {RUNE_MAX_LETTERS} at most, with a spacer (•) between
        words: one at a time, never first or last. Spacers do not make a name new: UNCOMMON•GOODS
        and UNCOMMONGOODS are the same rune, and a name can be etched only once.
      </p>
      <ol className={styles.steps}>
        <li>
          <strong>Minting.</strong> Anyone can call <code>mint(runeId, count)</code> at the mint
          price, up to the wallet cap, from the start time until the end time or the cap.
        </li>
        <li>
          <strong>Minted out.</strong> Once every mint is made, anyone can call{" "}
          <code>seal(runeId)</code>. The raise, the mint cap times the mint price, seeds the
          rune&rsquo;s pool, which opens.
        </li>
        <li>
          <strong>Pool open.</strong> The pool builds price history through the watch period. From
          the time the Runes page shows, anyone can call <code>openMarket(runeId)</code>.
        </li>
        <li>
          <strong>Perp live.</strong> The market trades on Markets like any other. The etcher takes
          the market&rsquo;s creator fees with <code>claimCreatorFees(runeId)</code>.
        </li>
        <li>
          <strong>Failed.</strong> If minting ends before the cap is reached, each minter calls{" "}
          <code>refund(runeId)</code> to take back what their mints paid.
        </li>
      </ol>
      <p>
        The launcher takes no raise below its minimum, so a rune&rsquo;s pool starts deep enough for
        a market: moving its price 2% has to cost at least what the Guarded tier asks.
      </p>
    </>
  );
}
