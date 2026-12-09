import type { ReactNode } from "react";
import { AppLink as Link } from "@/components/AppLink";
import { NETWORKS } from "@/lib/network";
import { DEPLOYMENTS_REPO_URL, SDK_REPO_URL } from "@/lib/site";
import { DocsToc } from "./DocsToc";
import styles from "./docs.module.css";

/** The two testnets the guide covers, with their public RPCs from the site's own settings. */
const ROBINHOOD_TESTNET = NETWORKS["robinhood-demo"];
const ELYSIUM_TESTNET = NETWORKS["elysium-testnet"];

/**
 * The guide's Python, as the page shows it. Every contract call in it is a function of the ABIs
 * in okean-perps-deployments, which the tests check against the contracts' own ABIs.
 */
export const PYTHON_EXAMPLES = {
  setup: `pip install "web3>=7"
git clone ${DEPLOYMENTS_REPO_URL}`,

  connect: `import json
from pathlib import Path

from web3 import Web3

CHAIN_ID = ${ROBINHOOD_TESTNET.CHAIN_ID}  # ${ROBINHOOD_TESTNET.WALLET_CHAIN_NAME}; ${ELYSIUM_TESTNET.CHAIN_ID} for ${ELYSIUM_TESTNET.WALLET_CHAIN_NAME}
RPC_URL = {
    ${ROBINHOOD_TESTNET.CHAIN_ID}: "${ROBINHOOD_TESTNET.DEFAULT_RPC_URL}",
    ${ELYSIUM_TESTNET.CHAIN_ID}: "${ELYSIUM_TESTNET.DEFAULT_RPC_URL}",
}[CHAIN_ID]

# This network's folder in the clone of okean-perps-deployments.
network = Path("okean-perps-deployments") / str(CHAIN_ID)
addresses = json.loads((network / "addresses.json").read_text())


def abi(name):
    return json.loads((network / "abis" / f"{name}.json").read_text())


w3 = Web3(Web3.HTTPProvider(RPC_URL))
assert w3.eth.chain_id == CHAIN_ID`,

  read: `factory = w3.eth.contract(address=addresses["contracts"]["MarketFactory"], abi=abi("MarketFactory"))

# Every market the factory has launched, oldest first.
count = factory.functions.marketCount().call()
markets = [factory.functions.marketAt(i).call() for i in range(count)]
for address in markets:
    pool, token, adapter, tier, creator, max_open_interest, created_at = (
        factory.functions.info(address).call()
    )
    # A later market can replace one on the same pool; marketOf names the current one.
    active = factory.functions.marketOf(pool).call() == address
    print(address, "tier", tier, "active" if active else "replaced")

# One market's state.
market = w3.eth.contract(address=markets[0], abi=abi("PerpMarket"))
adapter = w3.eth.contract(address=market.functions.adapter().call(), abi=abi("PoolTwapAdapter"))

price = adapter.functions.lastPrice().call()  # margin token per token, 18 decimals
status = adapter.functions.status().call()  # 0 live, 1 close-only, 2 paused
updated_at = adapter.functions.lastUpdatedAt().call()  # unix seconds

long_size = market.functions.longSize().call()  # tokens, 18 decimals
short_size = market.functions.shortSize().call()
open_interest_cap = market.functions.openInterestCap().call()  # margin token, 6 decimals
backing = market.functions.backing().call()  # margin token, 6 decimals


def margin_units(size):
    # size (18 decimals) x price (18 decimals) in margin-token units (6 decimals)
    return size * price // 10**30


print("price", price / 10**18, ["live", "close-only", "paused"][status], "updated", updated_at)
print("long open interest", margin_units(long_size) / 10**6)
print("short open interest", margin_units(short_size) / 10**6)
print("open interest cap", open_interest_cap / 10**6, "backing", backing / 10**6)`,

  write: `import os

# Testnet only: the margin token here is a test token of no value.
assert addresses["testnet"]

# The key comes from the environment, never from the code.
account = w3.eth.account.from_key(os.environ["OKEAN_TESTNET_PRIVATE_KEY"])


def send(call):
    tx = call.build_transaction(
        {"from": account.address, "nonce": w3.eth.get_transaction_count(account.address)}
    )
    signed = account.sign_transaction(tx)
    receipt = w3.eth.wait_for_transaction_receipt(w3.eth.send_raw_transaction(signed.raw_transaction))
    if receipt.status != 1:
        raise RuntimeError(f"reverted: {receipt.transactionHash.hex()}")
    return receipt


# The margin token the factory names, with the test token's ABI for this chain.
token_abi = {${ROBINHOOD_TESTNET.CHAIN_ID}: "TestUSDG", ${ELYSIUM_TESTNET.CHAIN_ID}: "TestUSDC"}[CHAIN_ID]
token = w3.eth.contract(address=factory.functions.usdc().call(), abi=abi(token_abi))

# The test token's faucet: 25,000 once a day; nextClaimAt is 0 when a claim is open.
if token.functions.nextClaimAt(account.address).call() == 0:
    send(token.functions.claim())

# Margin, in the margin token's 6 decimals. The market takes it with transferFrom.
margin = 100 * 10**6
send(token.functions.approve(market.address, margin))
send(market.functions.depositMargin(margin))

# Open: sizeDelta in tokens, 18 decimals; positive buys (long), negative sells (short).
size = 50 * 10**18
# Ask the market what the trade would fill at, then allow 1% worse.
# For a buy, limitPrice is the highest fill accepted.
fill = market.functions.trade(size, market.functions.MAX_PRICE().call()).call(
    {"from": account.address}
)[0]
send(market.functions.trade(size, fill * 101 // 100))
size_now, entry_price, _ = market.functions.positions(account.address).call()
print("position", size_now / 10**18, "entry", entry_price / 10**18)

# Close the whole position. A long closes by selling, so limitPrice is the lowest fill accepted.
fill = market.functions.close(0).call({"from": account.address})[0]
send(market.functions.close(fill * 99 // 100))

# Withdraw what is free.
send(market.functions.withdrawMargin(market.functions.withdrawable(account.address).call()))`,
} as const;

function Code({ children, label }: { children: string; label: string }) {
  return (
    <pre className={styles.codeBlock} aria-label={label} tabIndex={0}>
      <code>{children}</code>
    </pre>
  );
}

const repo = (
  <a href={DEPLOYMENTS_REPO_URL} target="_blank" rel="noopener noreferrer">
    okean-perps-deployments
  </a>
);

const SECTIONS: { id: string; title: string; body: ReactNode }[] = [
  {
    id: "python-setup",
    title: "Setup",
    body: (
      <>
        <Code label="Install web3.py and get the deployments">{PYTHON_EXAMPLES.setup}</Code>
        <p>
          The {repo} repository publishes each network&rsquo;s contract addresses and ABIs,
          generated from the contracts themselves, one folder per chain ID:
        </p>
        <ul>
          <li>
            <code>&lt;chain ID&gt;/addresses.json</code>: the network, its margin token, the
            deployed contracts and the deploy block. On a testnet it has{" "}
            <code>&quot;testnet&quot;: true</code>.
          </li>
          <li>
            <code>&lt;chain ID&gt;/abis/MarketFactory.json</code>, <code>PerpMarket.json</code> and{" "}
            <code>PoolTwapAdapter.json</code>: the market factory, each market and its price
            adapter.
          </li>
          <li>
            <code>{ROBINHOOD_TESTNET.CHAIN_ID}/abis/TestUSDG.json</code> and{" "}
            <code>{ELYSIUM_TESTNET.CHAIN_ID}/abis/TestUSDC.json</code>: each testnet&rsquo;s test
            margin token, with its faucet.
          </li>
        </ul>
        <p>
          Markets and their price adapters are deployed by the market factory, so their addresses
          are read from the chain, not from these files.
        </p>
      </>
    ),
  },
  {
    id: "python-connect",
    title: "Connect",
    body: (
      <>
        <p>
          Pick a testnet: {ROBINHOOD_TESTNET.WALLET_CHAIN_NAME} ({ROBINHOOD_TESTNET.CHAIN_ID}) or{" "}
          {ELYSIUM_TESTNET.WALLET_CHAIN_NAME} ({ELYSIUM_TESTNET.CHAIN_ID}). The RPCs are their
          public ones, the same this site uses.
        </p>
        <Code label="Connect to a testnet">{PYTHON_EXAMPLES.connect}</Code>
        <p>
          {ELYSIUM_TESTNET.WALLET_CHAIN_NAME}&rsquo;s public RPC refuses calls that arrive in a
          burst. The examples here make one call at a time.
        </p>
      </>
    ),
  },
  {
    id: "python-read",
    title: "Read markets",
    body: (
      <>
        <p>
          The market factory lists every market with <code>marketCount()</code> and{" "}
          <code>marketAt(index)</code>; <code>info(market)</code> gives its pool, token, price
          adapter, tier, creator, open-interest ceiling and launch time. A market&rsquo;s price is
          its adapter&rsquo;s last accepted price. Sizes are in tokens with 18 decimals, prices in
          margin token per token with 18 decimals, and amounts of the margin token have 6.
        </p>
        <Code label="List the markets and read one">{PYTHON_EXAMPLES.read}</Code>
      </>
    ),
  },
  {
    id: "python-write",
    title: "Open and close a position",
    body: (
      <>
        <p>
          Testnet only. The script reads the private key from the{" "}
          <code>OKEAN_TESTNET_PRIVATE_KEY</code> environment variable: never put a key in the code.
          The account needs a little of the chain&rsquo;s gas token, and claims test margin from the
          token&rsquo;s faucet.
        </p>
        <p>
          It deposits margin with <code>depositMargin(amount)</code> after <code>approve</code>,
          opens with <code>trade(sizeDelta, limitPrice)</code>, closes the whole position with{" "}
          <code>close(limitPrice)</code>, then withdraws with <code>withdrawMargin(amount)</code>.
          Each limit is the market&rsquo;s own answer to the same call made with{" "}
          <code>.call()</code>, moved 1% against the trade. A trade fails if the market is not live
          or the fill is past the limit.
        </p>
        <Code label="Open and close a position on a testnet">{PYTHON_EXAMPLES.write}</Code>
      </>
    ),
  },
  {
    id: "python-next",
    title: "Next steps",
    body: (
      <p>
        From TypeScript, the{" "}
        <a href={SDK_REPO_URL} target="_blank" rel="noopener noreferrer">
          okean-perps-sdk
        </a>{" "}
        reads markets, positions and vaults and sends trades from a viem wallet, with the same maths
        as this site. How markets, margin and liquidations work is in the{" "}
        <Link href="/docs/">docs</Link>.
      </p>
    ),
  },
];

/** Using the contracts from Python with web3.py, on the testnets. */
export function DocsPython() {
  return (
    <div className={styles.layout}>
      <DocsToc sections={SECTIONS.map(({ id, title }) => ({ id, title }))} />
      <article className={styles.article} aria-labelledby="python-title">
        <header className={styles.intro}>
          <h1 id="python-title">Using Okean Perps from Python</h1>
          <p>
            Okean Perps is plain EVM contracts, so any language that can call them works. This page
            covers Python with web3.py, on the testnets.
          </p>
        </header>
        {SECTIONS.map((section) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`${section.id}-title`}
            className={styles.section}
          >
            <h2 id={`${section.id}-title`}>{section.title}</h2>
            {section.body}
          </section>
        ))}
      </article>
    </div>
  );
}
