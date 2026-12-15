import { testDollarOf, type DeploymentsByNetwork } from "@/lib/deployments";
import { DOCS_TERMS as T, span, wholeAmount } from "@/lib/docsTerms";
import { DEMO_NETWORK_KEYS, NETWORKS, type NetworkKey } from "@/lib/network";
import { AddressLink } from "./DocsAddresses";
import styles from "./docs.module.css";

/** Each demo network's test dollar: its contract and the symbol it reports. */
const TEST_DOLLARS: Partial<Record<NetworkKey, { contract: string; symbol: string }>> = {
  "elysium-demo": { contract: "TestUSDC", symbol: "tUSDC" },
  "robinhood-demo": { contract: "TestUSDG", symbol: "tUSDG" },
};

/** Roughly how often the keeper's test swaps move each demo network's prices, in minutes. */
const DEMO_PRICE_MINUTES: Partial<Record<NetworkKey, number>> = {
  "robinhood-demo": 10,
  "elysium-demo": 30,
};

/** How the docs name a demo network's chain: the chain's own name for its testnet. */
export function testnetName(key: NetworkKey): string {
  return `${NETWORKS[key].FAMILY} testnet`;
}

function DemoTable({
  network,
  deployments,
}: {
  network: NetworkKey;
  deployments: DeploymentsByNetwork;
}) {
  const settings = NETWORKS[network];
  const file = deployments[network] ?? null;
  const dollar = TEST_DOLLARS[network];
  const dollarAddress = file ? testDollarOf(file) : null;
  const launcher = file?.contracts.TestTokenLauncher ?? null;
  return (
    <div className={styles.networkWrap} data-network={network}>
      <table className={styles.networkTable}>
        <caption>{testnetName(network)}</caption>
        <tbody>
          <tr>
            <th scope="row">Chain ID</th>
            <td className="num">{settings.CHAIN_ID}</td>
          </tr>
          <tr>
            <th scope="row">RPC</th>
            <td className={`num ${styles.wrap}`}>{settings.DEFAULT_RPC_URL}</td>
          </tr>
          <tr>
            <th scope="row">Gas token</th>
            <td>{settings.GAS_TOKEN.symbol}, the testnet&rsquo;s own</td>
          </tr>
          {settings.GAS_FAUCET && (
            <tr>
              <th scope="row">Gas faucet</th>
              <td className={styles.wrap}>
                <a href={settings.GAS_FAUCET.url} target="_blank" rel="noreferrer">
                  {settings.GAS_FAUCET.url.replace(/^https:\/\//, "")}
                </a>
              </td>
            </tr>
          )}
          <tr>
            <th scope="row">Explorer</th>
            <td className={styles.wrap}>
              <a href={settings.EXPLORER_URL} target="_blank" rel="noreferrer">
                {settings.EXPLORER_URL.replace(/^https:\/\//, "")}
              </a>
            </td>
          </tr>
          {dollar && dollarAddress && (
            <tr>
              <th scope="row">
                Margin token: {dollar.symbol} ({dollar.contract})
              </th>
              <td>
                <AddressLink network={settings} address={dollarAddress} />
              </td>
            </tr>
          )}
          {file && (
            <tr>
              <th scope="row">Market factory</th>
              <td>
                <AddressLink network={settings} address={file.contracts.MarketFactory} />
              </td>
            </tr>
          )}
          {launcher && (
            <tr>
              <th scope="row">Test token launcher</th>
              <td>
                <AddressLink network={settings} address={launcher} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The demo markets: where they run, with what, and how to get test tokens and launch one. Only a
 * build with demo networks has this section.
 */
export function DocsDemoMarkets({ deployments }: { deployments: DeploymentsByNetwork }) {
  const names = DEMO_NETWORK_KEYS.map(testnetName);
  const symbols = DEMO_NETWORK_KEYS.flatMap((key) => TEST_DOLLARS[key]?.symbol ?? []);
  const contracts = DEMO_NETWORK_KEYS.flatMap((key) => TEST_DOLLARS[key]?.contract ?? []);
  const either = (items: string[]) => items.join(" or ");
  const margins = DEMO_NETWORK_KEYS.map(
    (key) => `${TEST_DOLLARS[key]?.symbol} on ${testnetName(key)}`,
  ).join(" and ");
  const timers = DEMO_NETWORK_KEYS.flatMap((key) =>
    DEMO_PRICE_MINUTES[key]
      ? [`every ${DEMO_PRICE_MINUTES[key]} minutes on ${testnetName(key)}`]
      : [],
  ).join(" and ");
  return (
    <>
      <p>
        The demo markets on the Markets page run on {names.join(" and ")}: separate deployments of
        the same contracts, with test tokens of no value. Their margin is {margins}, free from each
        token&rsquo;s faucet. Nothing on them is worth anything, and nothing moves between them and
        the main networks. Opening a demo market asks your wallet to switch to its testnet.
      </p>
      <div className={styles.networks}>
        {DEMO_NETWORK_KEYS.map((key) => (
          <DemoTable key={key} network={key} deployments={deployments} />
        ))}
      </div>
      <h3 id="demo-faucet">Test tokens</h3>
      <p>
        Call <code>claim()</code> on {either(contracts)} for {wholeAmount(T.testFaucetAmount)}{" "}
        {either(symbols)}, once every {span(T.testFaucetCooldown)} per address. Gas is paid in the
        testnet&rsquo;s own coin.
      </p>
      <h3 id="demo-launch">Launching a test token</h3>
      <ol className={styles.steps}>
        <li>
          Approve up to {wholeAmount(T.testLaunchAmount)} {either(symbols)} to the test token
          launcher.
        </li>
        <li>
          Call <code>launch()</code>. It makes a token with a supply of{" "}
          {(T.testTokenSupply / 10n ** 18n).toLocaleString("en-US")} and its pool, puts the test
          dollars and some of the token into the pool for good, registers the pool with the market
          factory and sends you the rest of the token.
        </li>
        <li>
          Once the pool has been watched for the Guarded tier&rsquo;s minimum age (see{" "}
          <a href="#tiers">The two tiers</a>), approve at least the Guarded tier&rsquo;s creator
          stake to the market factory and call <code>createMarket(pool, 0, stake)</code>. The market
          then shows under Demo markets on the Markets page.
        </li>
      </ol>
      <h3 id="demo-prices">Demo prices</h3>
      <p>
        The demo markets price from test pools on {names.join(" and ")} that nobody else trades in,
        so on their own their prices would stay flat. A keeper makes small automated test swaps in
        those pools on a timer, about {timers}, so the demo prices move a little. Each price follows
        a small random walk that stays within about 1.5% of its start. The moves are made on purpose
        for testing and say nothing about any real market or token.
      </p>
    </>
  );
}
