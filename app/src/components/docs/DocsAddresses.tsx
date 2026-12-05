import type { Deployments } from "@/lib/deployments";
import { DEPLOYMENT_LABEL, IS_TESTNET, explorerAddressUrl } from "@/lib/network";
import { PreviewEmpty } from "../PreviewEmpty";
import ui from "../ui.module.css";
import styles from "./docs.module.css";

type Group = keyof Pick<Deployments, "contracts" | "external">;

/** What each key of the deployments file is, in the order the list shows them. */
const NAMES: ReadonlyArray<[Group, string, string]> = [
  ["contracts", "MarketFactory", "Market factory: registers pools and launches every market"],
  ["contracts", "MarketDeployer", "Market deployer: deploys markets for the factory only"],
  ["contracts", "TestUSDC", "Test USDC: the testnet's margin token, with a faucet"],
  ["contracts", "TestTokenLauncher", "Test token launcher: a token and its pool in one go"],
  ["external", "UniswapV3Factory", "Uniswap v3 factory: only its pools can have a market"],
  ["external", "UniswapV3SwapRouter", "Uniswap v3 swap router, used by the test tools"],
  ["external", "WrappedHYPE", "Wrapped HYPE, used by the test tools"],
];

/** The build's addresses, from its deployments file, each linked to the network's explorer. */
export function DocsAddresses({ deployments }: { deployments: Deployments | null }) {
  if (deployments === null) {
    return (
      <PreviewEmpty>
        Every contract address is listed here, linked to the explorer, once {DEPLOYMENT_LABEL} goes
        live.
      </PreviewEmpty>
    );
  }
  const rows = NAMES.flatMap(([group, key, label]) => {
    const address = (deployments[group] as Record<string, `0x${string}` | undefined>)[key];
    return address ? [{ key, label, address }] : [];
  });
  return (
    <>
      <p>
        These are the addresses this site uses, from its deployments file. Every market and its
        price adapter are deployed by the market factory, which lists them all.
        {IS_TESTNET &&
          " On testnet, the Uniswap v3 contracts are our own deployments of the official, unmodified code."}
      </p>
      <dl className={styles.addresses}>
        {rows.map((row) => (
          <div key={row.key} data-contract={row.key}>
            <dt>{row.label}</dt>
            <dd>
              <a
                href={explorerAddressUrl(row.address)}
                target="_blank"
                rel="noreferrer"
                className={`num ${styles.wrap}`}
              >
                {row.address}
                <span className={ui.visuallyHidden}> (opens the explorer)</span>
              </a>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
