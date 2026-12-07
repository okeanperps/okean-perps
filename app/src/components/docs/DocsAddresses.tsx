import type { DeploymentsByNetwork } from "@/lib/deployments";
import { NETWORKS, NETWORK_KEYS, explorerAddressUrl, type NetworkSettings } from "@/lib/network";
import { DEPLOYMENTS_REPO_URL, SDK_REPO_URL } from "@/lib/site";
import ui from "../ui.module.css";
import { MarginTokenCell } from "./MarginTokenCell";
import styles from "./docs.module.css";

type Group = "contracts" | "external";

/** What each key of a deployments file is, in the order the tables show them. */
const NAMES: ReadonlyArray<[Group, string, string]> = [
  ["contracts", "MarketFactory", "Market factory: registers pools and launches every market"],
  ["contracts", "MarketDeployer", "Market deployer: deploys markets for the factory only"],
  ["contracts", "TestUSDC", "Test USDC: the testnet's margin token, with a faucet"],
  ["contracts", "TestTokenLauncher", "Test token launcher: a token and its pool in one go"],
  ["external", "UniswapV3Factory", "Uniswap v3 factory: only its pools can have a market"],
  ["external", "UniswapV3SwapRouter", "Uniswap v3 swap router, used by the test tools"],
  ["external", "WrappedHYPE", "Wrapped HYPE, used by the test tools"],
];

export function AddressLink({ network, address }: { network: NetworkSettings; address: string }) {
  return (
    <a
      href={explorerAddressUrl(network, address)}
      target="_blank"
      rel="noreferrer"
      className={`num ${styles.wrap}`}
    >
      {address}
      <span className={ui.visuallyHidden}> (opens the {network.EXPLORER_NAME})</span>
    </a>
  );
}

/** One network: how to reach it, its margin token and its contracts, each linked to its explorer. */
function NetworkTable({
  network,
  deployments,
}: {
  network: NetworkSettings;
  deployments: DeploymentsByNetwork[keyof DeploymentsByNetwork];
}) {
  const rows = deployments
    ? NAMES.flatMap(([group, key, label]) => {
        const address = (deployments[group] as Record<string, `0x${string}` | undefined>)[key];
        return address ? [{ key, label, address }] : [];
      })
    : [];
  return (
    <div className={styles.networkWrap} data-network={network.KEY}>
      <table className={styles.networkTable}>
        <caption>{network.CHAIN_NAME}</caption>
        <tbody>
          <tr>
            <th scope="row">Chain ID</th>
            <td className="num">{network.CHAIN_ID}</td>
          </tr>
          <tr>
            <th scope="row">RPC</th>
            <td className={`num ${styles.wrap}`}>{network.DEFAULT_RPC_URL}</td>
          </tr>
          <tr>
            <th scope="row">Gas token</th>
            <td>{network.GAS_TOKEN.symbol}</td>
          </tr>
          <tr>
            <th scope="row">Margin token</th>
            <td>
              <MarginTokenCell network={network.KEY} deployed={deployments !== null} />
            </td>
          </tr>
          <tr>
            <th scope="row">Explorer</th>
            <td className={styles.wrap}>
              <a href={network.EXPLORER_URL} target="_blank" rel="noreferrer">
                {network.EXPLORER_URL.replace(/^https:\/\//, "")}
              </a>
            </td>
          </tr>
          {rows.map((row) => (
            <tr key={row.key} data-contract={row.key}>
              <th scope="row">{row.label}</th>
              <td>
                <AddressLink network={network} address={row.address} />
              </td>
            </tr>
          ))}
          {deployments === null && (
            <tr>
              <th scope="row">Contracts</th>
              <td>
                Listed here, linked to the explorer, once {network.DEPLOYMENT_LABEL} goes live.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Every network this site serves, each with its own contracts from its deployments file. */
export function DocsNetworks({ deployments }: { deployments: DeploymentsByNetwork }) {
  const testnet = NETWORK_KEYS.some((key) => NETWORKS[key].IS_TESTNET);
  return (
    <>
      <p>
        {NETWORK_KEYS.length > 1
          ? "Each network runs its own copy of the contracts, with its own markets, margin token and accounts. Nothing moves between networks. "
          : ""}
        These are the addresses this site uses, from each network&rsquo;s deployments file. Every
        market and its price adapter are deployed by the market factory, which lists them all. The
        margin token is the one the market factory names.
        {testnet &&
          " On testnet, the Uniswap v3 contracts are our own deployments of the official, unmodified code."}
      </p>
      <div className={styles.networks}>
        {NETWORK_KEYS.map((key) => (
          <NetworkTable key={key} network={NETWORKS[key]} deployments={deployments[key] ?? null} />
        ))}
      </div>
      <h3 id="developers">Building on Okean Perps</h3>
      <p>
        The{" "}
        <a href={DEPLOYMENTS_REPO_URL} target="_blank" rel="noopener noreferrer">
          okean-perps-deployments
        </a>{" "}
        repository publishes the mainnet contract addresses and ABIs for Robinhood Chain and
        Elysium, generated from the contracts themselves. The TypeScript SDK,{" "}
        <a href={SDK_REPO_URL} target="_blank" rel="noopener noreferrer">
          okean-perps-sdk
        </a>
        , reads markets, positions and vaults, sends trades, vault deposits and market launches from
        a viem wallet, and uses the same maths as this site.
      </p>
    </>
  );
}
