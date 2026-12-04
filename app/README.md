# Okean Perps web app

The web app for Okean Perps on Elysium testnet: a static Next.js site that reads the chain directly
and talks to browser wallets. It has no server and holds no keys or funds, so any static host can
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

| Variable                              | Purpose                                                        |
| ------------------------------------- | -------------------------------------------------------------- |
| `NEXT_PUBLIC_NETWORK`                 | `testnet` (default) or `mainnet`.                              |
| `NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL` | RPC for Elysium testnet (99801). Defaults to the public RPC.   |
| `NEXT_PUBLIC_ELYSIUM_RPC_URL`         | RPC for Elysium mainnet (99901). Defaults to the public RPC.   |
| `NEXT_PUBLIC_INDEXER_URL`             | Indexer base URL, without `/v1`. Optional.                     |
| `DEPLOYMENTS_FILE`                    | Build only: another deployments file, such as a local chain's. |

Values are baked into the static build. The chain is defined in `src/lib/chain.ts`. Library chain
lists carry a different chain under the Elysium name, so lint blocks importing them.

Each build is for one network, set by `NEXT_PUBLIC_NETWORK`. A mainnet build uses chain 99901,
has no Testnet labels or testnet copy, no test tokens page or test-token launcher, and shows a
risk notice in the footer and on the trade and vault pages.

Contract addresses come from `deployments/99801.json` (testnet) or `deployments/99901.json`
(mainnet), written by the deploy script. The build
reads it and the app checks it against the schema in `src/lib/deployments.ts`; a malformed file
fails the build. `TestUSDC`, `TestTokenLauncher`, `UniswapV3SwapRouter` and `WrappedHYPE` are
required on testnet only: the mainnet file lists just `MarketFactory`, `MarketDeployer` and
`UniswapV3Factory`.

Without the file the app builds as a preview: every page shows its full layout with empty states
saying what will appear once the deployment is live, reads nothing from our contracts,
and shows no figures. Wallet connection and navigation still work.

Live figures (prices, open interest, capital, funding, leverage, liquidation prices) are read
from the chain. The indexer adds 24 h change and volume, candles, trade lists, account history
and vault history; without it those show as n/a or are left out, the price chart falls back to
the adapter's recent price updates read from the chain, and everything else keeps working.

## Scripts

| Script              | What it does                                        |
| ------------------- | --------------------------------------------------- |
| `npm run dev`       | Local development server                            |
| `npm run build`     | Static build into `out/`                            |
| `npm run lint`      | ESLint and Prettier check                           |
| `npm run typecheck` | Route types and TypeScript check                    |
| `npm test`          | Unit and component tests, including WCAG AA colours |
| `npm run test:int`  | Integration tests against the contracts on anvil    |

CI (`.github/workflows/app.yml`) runs lint, typecheck, build and tests on every pull request, and
checks the built site with Lighthouse for performance and accessibility scores of at least 90.

## Pages

| Page           | What it does                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `/`            | Every market with its live price, open interest, skew, vault and insurance                                     |
| `/trade`       | `?market=0x…`: price chart, the market's live views, an order panel and the account's position                 |
| `/vault`       | Every market's vault; `?market=0x…` shows one with its capital, insurance, share value, deposit and withdrawal |
| `/portfolio`   | An account's positions, margin and vault shares in every market; `?account=0x…` views any address read only    |
| `/launch`      | Find a token's USDC pool (`?token=` or `?pool=`), register it, wait for a tier to qualify and launch a market  |
| `/test-tokens` | The test USDC faucet and the one-click test token launcher                                                     |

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

Browser wallets only, found through the standard wallet discovery event. No third-party relay or
project ID is used. Pages show markets and prices without a wallet.
