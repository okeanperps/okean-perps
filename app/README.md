# Okean Perps web app

The web app for Okean Perps: a static Next.js site that reads the chain directly and talks to
browser wallets. A testnet build serves Elysium testnet; a mainnet build serves Robinhood Chain
and Elysium. It has no server and holds no keys or funds, so any static host can
serve a copy of `out/`.

## Requirements

- Node.js 24 and npm
- Foundry, to build the contracts the app reads its ABIs from

## Setup

```
cd contracts && forge build && cd ../app
npm ci
npm run abis
cp .env.example .env.local
```

`npm run abis` writes typed ABIs to `src/generated/abis.ts` from the Foundry build output in
`contracts/out`. They are generated, never copied by hand, and not committed.

## Configuration

| Variable                                | Purpose                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_NETWORK`                   | `testnet` (default) or `mainnet`.                                                                     |
| `NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL`   | RPC for Elysium testnet (99801), also for a mainnet build’s demo markets. Defaults to the public RPC. |
| `NEXT_PUBLIC_ELYSIUM_RPC_URL`           | RPC for Elysium mainnet (99901). Defaults to the public RPC.                                          |
| `NEXT_PUBLIC_ROBINHOOD_RPC_URL`         | RPC for Robinhood Chain mainnet (4663). Defaults to the public RPC.                                   |
| `NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL` | Mainnet builds, for the demo markets: Robinhood Chain testnet (46630). Defaults to the public RPC.    |
| `NEXT_PUBLIC_INDEXER_URL`               | Elysium indexer base URL (testnet or mainnet, as built), without `/v1`. Optional.                     |
| `NEXT_PUBLIC_ROBINHOOD_INDEXER_URL`     | Robinhood Chain indexer base URL, without `/v1`. Optional.                                            |
| `NEXT_PUBLIC_PRIVY_APP_ID`              | Privy App ID for wallet sign-in. Optional; never the App Secret.                                      |
| `DEPLOYMENTS_FILE`                      | Testnet builds only: another deployments file, such as a local chain's.                               |

Values are baked into the static build. The chains are defined in `src/lib/chain.ts` from the
settings in `src/lib/network.ts`. Library chain lists carry a different chain under the Elysium
name, so lint blocks importing them.

`NEXT_PUBLIC_NETWORK` sets the build. A testnet build serves Elysium testnet (99801) only, as
before. A mainnet build serves Robinhood Chain (4663, ETH for gas) and Elysium (99901, HYPE for
gas), each a separate deployment with its own contracts and accounts; nothing moves between them.
A switch in the header picks the network every page shows, remembered in the browser, and asks a
connected wallet to move to that chain. A first visit starts on Robinhood Chain. A mainnet build
has no Testnet labels or testnet copy, no test tokens page or test-token launcher, and shows a
risk notice in the footer of every page and beside the two forms that take money: the order form
and the vault deposit form. Demo markets leave it off their forms.

Each network's margin token is the one its market factory names (`MarketFactory.usdc`); the app
reads its symbol and decimals from the token and uses that symbol in all copy, forms and the risk
notice. Until it is read, copy says "stablecoin". Markets use 6-decimal margin, so the app sends
nothing on a network whose token reports other decimals.

Contract addresses come from `deployments/99801.json` (testnet), and from
`deployments/4663.json` and `deployments/99901.json` (mainnet), written by the deploy scripts.
The build reads each and the app checks it against the schema in `src/lib/deployments.ts`,
including its chain ID; a malformed file fails the build. `TestUSDC`, `TestTokenLauncher`,
`UniswapV3SwapRouter` and `WrappedHYPE` are required on testnet only: the mainnet files list just
`MarketFactory`, `MarketDeployer` and `UniswapV3Factory`. A test network's file may also list
`QuantumAccountFactory`; a mainnet file that does fails the build.

Without a network's file the app builds that network as a preview: every page shows its full
layout with empty states saying what will appear once the deployment is live, reads nothing from
our contracts, and shows no figures. Wallet connection and navigation still work.

Live figures (prices, open interest, capital, funding, leverage, liquidation prices) are read
from the chain. The indexer adds 24 h change and volume, candles, trade lists, account history
and vault history; without it those show as n/a or are left out, the price chart falls back to
the adapter's recent price updates read from the chain, and everything else keeps working.

### Runes

`/runes` serves the test networks only (a mainnet build's demo networks, a testnet build's own);
mainnet never shows it. Once a network's deployments file lists `contracts.RuneLauncher`, the
mint board lists its runes from the network's indexer (`/v1/runes`), or straight from the
launcher when there is no indexer or it does not answer. A wallet's mints, the smallest raise
the launcher takes (read from its own seed plan and the Guarded tier) and every allowance are
read from the chain. Etching, minting (after letting the launcher take the mint's cost in the
test dollar), refunds, sealing, opening the market and claiming creator fees are sent from the
connected wallet on the rune's network, each simulated first. The name and symbol rules are the
launcher's own, checked against the same cases as the SDK's. The "Happening now" feed also shows
rune etches, mint-outs and rune perp markets opening. Without a launcher the pages keep their
empty states.

### Demo markets

A mainnet build also lists demo markets on `/markets`, under their own heading: markets on
Robinhood Chain testnet (46630) and Elysium testnet (99801), with test tokens of no value. Their
contracts come from `deployments/46630.json` and `deployments/99801.json`, and their markets are
read from each factory exactly like the mainnet ones. Each card names its chain (Robinhood Chain or
Elysium) and its margin token as the factory names it (tUSDG or tUSDC). Before a testnet has a
market, the pools seeded for the demo (the first launches through its test-token launcher) are
listed as opening soon, with no figures.

The network's own markets get a section above the demo markets once one exists; until then the
page shows no empty box. A demo market's link carries its chain ID (`?chain=46630`), which makes
its trade and vault pages read and write on that testnet, for that page only, and asks a connected
wallet to switch to it. The network switch never offers the testnets, and the Markets and trade
pages name them by their chain and "demo" only. The docs' Demo markets section gives each
testnet's chain ID, RPC and contracts, the faucet and how to launch a test token.

### Quantum accounts

On the test networks (the demo networks of a mainnet build, Elysium testnet in a testnet build)
`/quantum` opens a quantum account: a contract that holds the margin token for trading, from which
margin can only leave with a hash-based signature (OQA1 rev 4). Without a network's
`QuantumAccountFactory` the page says it opens once deployed. A mainnet build's page without
`?chain=` lists the demo networks.

Signing, the pending store, the key tree cache and the lock across tabs come from the TypeScript
SDK's quantum helpers, copied into `src/lib/oqa1` until the app depends on the published package,
and checked against the shared `oqa1-vectors.json` (`test/fixtures`).

- **Creating:** the browser makes a 32-byte master secret, derives this chain's first key tree from
  it and builds its 1,024 one-time keys, with a progress bar. The secret is shown once, with a
  backup file to download, and is never sent or kept. The connected wallet becomes the everyday
  key, and the visitor sets the daily deposit limit.
- **Trading:** on a market's page, "Trade from: Quantum account" sends the order form's and the
  position card's writes through the account's `everyday(target, data)`, signed by the wallet.
  A market the account does not allow yet shows "Allow this market" instead of the order form: an
  `allowMarket` call signed with the secret.
- **Withdrawing:** the visitor loads the secret or the backup file; the SDK reads the account's
  `nextLeaf`, reserves that key for the margin token's transfer to the wallet, checks it (the
  transfer is run alone from the account, without any signature), then signs, stores and sends it.
- **Gas:** calls made through `everyday` are sent with a quarter more gas than estimated, as the
  call inside gets only 63/64 of what is left. A signed call carries its own inner gas.

What the browser keeps, all public: the account's address and the everyday key and daily limit it
was asked to be made with, each tree's public part, and each key's reserved call and signed message
until it lands, in IndexedDB. The SDK's helpers hold a lock shared by the browser's tabs
(`navigator.locks`) while they read the next key, sign, store and send; a browser without it, or
without IndexedDB, signs nothing. While the account's next key has a stored message, only that
exact message is sent again; a call reserved and not signed (the page closed before signing) is
only finished, with the secret. A signed call counts as done only when the account's `Executed` log
reports the call inside succeeded. The page shows the last key used and asks visitors to sign from
one browser at a time. The last key is kept for moving the account to a new tree: the account page offers
that move at any time through the SDK's `rotateQuantumAccount`, warns from key 900, and at the last
key offers nothing else. The new tree comes from the same master secret. The account's address
follows from its first tree's public seed and root alone (`predictAddress(pubSeed, root)`) and is
shown only once the account exists. Whoever creates the account first sets its everyday key and
daily limit: if they differ from what was asked, the page offers only a signed `setEverydayKey` and
`setDailyCap` to set it as asked, or a signed withdrawal of everything, and trading from it stays
closed until it matches.

The account's ABI is written out in `src/lib/quantumAbi.ts` until the account contracts are built in
`contracts/`, when the generated ABI replaces it.

### Pools that can become markets

While a network has fewer than ten live markets, the market list on the landing page (`/`) and the list on `/markets`
show, after the markets, the stablecoin pools that could become markets. They are labelled as
pools, not markets.

`npm run build` first runs `scripts/launch-pools.mjs`. For each network of the build that has a
deployments file, it reads the market factory's stablecoin, DEX factory and Guarded numbers, then
finds every pool that DEX factory created with the stablecoin from its `PoolCreated` logs (in
chunks, from block 0). It writes them to `src/generated/launch-pools.json`, with each pool's
token, fee and tick spacing from the log. Two kinds of pool are left out:

- pools with a tick spacing under 10, which the factory refuses;
- pools holding less than half the Guarded minimum move cost in the stablecoin, which cannot pass
  the factory's depth check.

The scan uses the same RPC variables as the app and fails the build if an RPC does not answer.
The list is rebuilt each time.

In the browser the page reads each listed pool live, at one block, through Multicall3 where the
chain has it:

- the token's name and symbol;
- whether the pool is registered with our market factory, and when its Guarded watch period ends;
- its 30-minute time-averaged price, and a small chart of hourly averages over a day, or of the
  last 30 minutes;
- the depth check: once the watch period has passed, from the factory's own `preview`. Before
  that the factory refuses to answer, so `src/lib/poolDepth.ts` does the same calculation
  (TickMath, PoolDepth and PoolBand, line for line). An integration test checks it equals
  `preview`.

Pools deep enough for Guarded are listed deepest first, each with the cost to move its price 2%
and the open-interest cap a Guarded market would get. Each pool's button follows the factory's
rules: "Register this pool" before registration, a countdown while it is watched, then "Launch
this market", which opens `/launch` with the pool filled in. Pools with a market are listed with
the markets instead.

## Scripts

| Script               | What it does                                            |
| -------------------- | ------------------------------------------------------- |
| `npm run dev`        | Local development server                                |
| `npm run build`      | Pool list from the chain, then static build into `out/` |
| `npm run lint`       | ESLint and Prettier check                               |
| `npm run typecheck`  | Route types and TypeScript check                        |
| `npm test`           | Unit and component tests, including WCAG AA colours     |
| `npm run test:int`   | Integration tests against the contracts on anvil        |
| `npm run test:built` | Checks on the built site in `out/`, after a build       |

CI (`.github/workflows/app.yml`) runs lint, typecheck, build and tests on every pull request, checks
that every built page links its icons, and checks the built site with Lighthouse for performance
and accessibility scores of at least 90.

## Pages

| Page           | What it does                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`            | The landing page, reached through the logo: every market with its live price, open interest, skew, vault and insurance                                                                        |
| `/docs`        | How it works, the two tiers read from the factory, and each network's details and contract addresses                                                                                          |
| `/markets`     | Every market to pick from; `?market=0x…`: price chart, the market's live views, an order panel and the account's position. `/trade` (the old address) sends visitors here with the same query |
| `/vault`       | Every market's vault; `?market=0x…` shows one with its capital, insurance, share value, deposit and withdrawal                                                                                |
| `/portfolio`   | An account's positions, margin and vault shares in every market; `?account=0x…` views any address read only                                                                                   |
| `/launch`      | Find a token's margin-token pool (`?token=` or `?pool=`), register it, wait for a tier and launch a market                                                                                    |
| `/quantum`     | Test networks only: create a quantum account, deposit to it, and withdraw from it with its master secret (`?chain=` on a mainnet build)                                                       |
| `/test-tokens` | Testnet only: the test USDC faucet and the one-click test token launcher                                                                                                                      |

Every page opens in the light theme; the switch in the header moves to dark and the choice is kept
for the next visit. Shared links show a preview: each page's own title and description, and a
1200×630 card (`/og-image.png`) drawn at build time from the logo marks in `src/lib/brand.ts`.
Every page links the tab icon, `/icon.svg` and `/favicon.ico` (16, 32 and 48 px), and the
home-screen icon `/apple-icon.png`, all drawn at build time from the same mark.
Links are made absolute on `https://www.okeanperps.com` (`src/lib/site.ts`). The mainnet build
also writes `robots.txt` and a `sitemap.xml` of the public pages; a testnet build asks search
engines to stay away, marks every page noindex and has no sitemap.

Orders show the fill price, fees and the liquidation price after the trade before signing:
from the market's own simulation when the account's margin is already in, otherwise estimated at
the expected fill, with the trade simulated again before the wallet is asked to sign. Leverage
is bounded by the market's live `maxLeverageBps` for the side, and the liquidation price comes
from its `liquidationPriceFor` view. Tier numbers are always read from `tierParams`.

Closing, withdrawing margin and withdrawing liquidity read only the chain, never the indexer,
so they work while it is down. Vault history charts come from the indexer and are left out
without it.
Every transaction is simulated before the wallet is asked to sign, and a refusal is explained
from the contract's own error.

A market that is winding down shows a banner on its trade and vault pages, counting down to its
`closeExpiredOpensAt`. Opening, adding to a position and depositing liquidity are disabled with
the reason; closing, reducing and withdrawals work as before. The market's creator gets a "Start
wind-down" action behind a confirmation that it cannot be undone. Once the seven days have
passed, anyone can close the positions left: the accounts come from the indexer's trade list and
are checked on chain, and any account can also be entered by hand. Shares written off after a
vault's liquidity fell to zero read as zero.

## Wallets

With `NEXT_PUBLIC_PRIVY_APP_ID` set, wallets come through Privy's React SDK and its wagmi
integration: a visitor connects a wallet they already use, or signs in with email or a social
account and gets an embedded wallet. Which login methods are offered is set in the Privy
dashboard, which must also list the site's domains. Privy is given our own chain definitions only:
Robinhood Chain (4663) and Elysium (99901) on mainnet, Elysium testnet (99801) on testnet.

Privy's code loads only when a visitor clicks Connect wallet, or after the page has settled for a
visitor who was signed in on an earlier visit, so it never delays the first paint. Every
transaction still goes through the same wagmi configuration and is simulated before signing.

Only the App ID belongs in the site: it is public. The Privy App Secret is for servers, and this
site has none; the build refuses a value that looks like a secret.

Without an App ID the site connects browser wallets directly, found through the standard wallet
discovery event, with no third-party relay or project ID. Pages show markets and prices without a
wallet either way.
