import { AppLink as Link } from "@/components/AppLink";
import type { DeploymentsByNetwork } from "@/lib/deployments";
import { ALL_NETWORK_KEYS, NETWORKS } from "@/lib/network";
import { ROTATE_LEAF, ROTATE_WARN_LEAF } from "@/lib/quantumAccount";
import { OQA1_LEAVES as LEAVES } from "@/lib/oqa1/oqa1";
import { AddressLink } from "./DocsAddresses";
import styles from "./docs.module.css";

/** The networks quantum accounts are open on: the build's test networks. */
export const QUANTUM_NETWORK_KEYS = ALL_NETWORK_KEYS.filter((key) => NETWORKS[key].IS_TESTNET);

/** How the docs name a test network: as every page of the build names it. */
function networkName(key: (typeof QUANTUM_NETWORK_KEYS)[number]) {
  return NETWORKS[key].CHAIN_LABEL;
}

/**
 * Quantum accounts: what they protect and what they do not, the two keys, the master secret and
 * how a withdrawal is signed.
 */
export function DocsQuantum({ deployments }: { deployments: DeploymentsByNetwork }) {
  const names = QUANTUM_NETWORK_KEYS.map(networkName).join(" and ");
  const deployed = QUANTUM_NETWORK_KEYS.flatMap((key) => {
    const factory = deployments[key]?.contracts.QuantumAccountFactory;
    return factory ? [{ key, factory }] : [];
  });
  return (
    <>
      <p>
        A quantum account is a contract that holds your margin token for trading on Okean markets.
        Your margin can only leave this account with a quantum-resistant key: a hash-based signature
        that the account checks on chain. They are open on {names} for now, with tokens of no value.{" "}
        <Link href="/quantum/">Open a quantum account</Link>.
      </p>
      <h3 id="quantum-protects">What it protects, and what it does not</h3>
      <p>
        It protects the funds held in the account. Your wallet&rsquo;s key, like every key on these
        chains today, is an elliptic-curve key, which a large enough quantum computer could break.
        Someone who broke it could trade with the account on Okean markets, within its daily limit,
        and could lose margin doing so, but could not send anything out of the account: that takes
        the account&rsquo;s own hash-based signature.
      </p>
      <p>
        It does not protect anything else. The chains themselves still use ordinary keys until their
        networks upgrade, and so do your wallet and everything held outside the account. Margin
        inside a market is held by that market under its own rules, like anyone else&rsquo;s.
      </p>
      <h3 id="quantum-keys">Two keys</h3>
      <ul>
        <li>
          <strong>The everyday key</strong> is your wallet. It pays the gas and can only deposit
          margin and liquidity into the Okean markets and vaults the account allows, trade, close,
          and withdraw back. Allowing a market takes a signature from the master secret. Whatever
          comes out of a market lands back in the account.
        </li>
        <li>
          <strong>The master secret</strong> is 32 random bytes made in your browser when you create
          the account. It is shown once, with a backup file to download; it is never sent anywhere
          and never stored on a server. Moving funds out of the account, allowing a market, and
          changing the daily limit or the everyday key all take a signature from it.
        </li>
      </ul>
      <p>
        Each key tree has one account, and the first transaction that creates it sets its everyday
        key and daily limit. If another transaction gets there before yours with other settings, the
        account is still yours, since only your master secret can move funds out of it or change it.
        The account page then offers two things only: set it as you asked, or withdraw everything to
        your wallet. The account&rsquo;s address is shown only once it exists.
      </p>
      <h3 id="quantum-daily-limit">The daily limit</h3>
      <p>
        The daily limit, set when the account is made, caps how much the everyday key can deposit
        into markets each day. It counts new deposits only. It starts again at midnight UTC, so
        around midnight up to twice the limit can go in within a few minutes.
      </p>
      <p>
        It does not protect money already in markets. Margin and liquidity already deposited can
        still be lost through trades made with the everyday key, so whoever holds your wallet can
        lose it.
      </p>
      <p>
        Nobody can recover a lost master secret: without it, nothing can leave the account. Anyone
        who has it can move everything in the account, so keep it as you would a wallet&rsquo;s
        recovery phrase.
      </p>
      <h3 id="quantum-signing">How a withdrawal is signed</h3>
      <p>
        The master secret gives each chain its own tree of {LEAVES.toLocaleString("en-US")} one-time
        keys (WOTS+ keys under a Merkle tree, built only from keccak256), so no key is used on two
        chains. The account stores the tree&rsquo;s root and accepts each key once, in order. To
        withdraw, you load the master secret or the backup file and your browser signs the
        withdrawal with the account&rsquo;s next key, then clears the master secret. Anyone may send
        a signed withdrawal; the signature fixes the chain, the account, the key tree and key, the
        recipient, the amount and the gas for the transfer.
      </p>
      <p>
        Building every key takes about 20 seconds. Your browser then keeps the public part of the
        tree, never the master secret, and checks it against the account&rsquo;s root before each
        use, so later withdrawals sign in a moment. In another browser the keys are built once more.
      </p>
      <p>
        A one-time key must never sign two different messages: two signatures from one key would let
        someone forge a third. So the site keeps each signed withdrawal in your browser until it
        lands and, if it has not, sends that same one again: it can always land while its key is the
        account&rsquo;s next one, and there is no way to replace it. Tabs of one browser take turns
        to sign. Another browser or device does not know what this one has signed, so sign from one
        browser at a time. The account page shows the last key used. The last of the{" "}
        {LEAVES.toLocaleString("en-US")} keys is kept for moving the account to a new tree, so{" "}
        {ROTATE_LEAF.toLocaleString("en-US")} withdrawals and other signed calls can be made before
        that.
      </p>
      <p>
        The account page offers that move at any time and warns once {ROTATE_WARN_LEAF} keys are
        used. It uses one key and gives the account a new tree of {LEAVES.toLocaleString("en-US")},
        made from the same master secret, so the backup file keeps working. The account never goes
        back to a tree it has had.
      </p>
      {deployed.length > 0 && (
        <div className={styles.networks}>
          {deployed.map(({ key, factory }) => (
            <div key={key} className={styles.networkWrap} data-network={key}>
              <table className={styles.networkTable}>
                <caption>{networkName(key)}</caption>
                <tbody>
                  <tr>
                    <th scope="row">Quantum account factory</th>
                    <td>
                      <AddressLink network={NETWORKS[key]} address={factory} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
