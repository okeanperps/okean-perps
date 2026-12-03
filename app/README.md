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
| `NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL` | RPC for Elysium testnet (99801).                               |
| `NEXT_PUBLIC_INDEXER_URL`             | Indexer base URL, without `/v1`. Optional.                     |
| `DEPLOYMENTS_FILE`                    | Build only: another deployments file, such as a local chain's. |

Values are baked into the static build. The chain is defined in `src/lib/chain.ts`. Library chain
lists carry a different chain under the Elysium name, so lint blocks importing them.

Contract addresses come from `deployments/99801.json`, written by the deploy script. The build
reads it and fails without it; the app checks it against the schema in `src/lib/deployments.ts`.

Live figures (prices, open interest, capital) are read from the chain. The indexer adds 24 h
change and volume; without it those show as n/a and everything else keeps working.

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

| Page         | What it does                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`          | Every market with its live price, open interest, skew, vault and insurance                                                                                           |
| `/vault`     | Every market's vault; `?market=0x…` shows one with its capital, insurance, share value, deposit and the two-step withdrawal                                          |
| `/portfolio` | An account's positions, margin and vault shares in every market, with close, add margin and withdraw margin; any address can be viewed read only with `?account=0x…` |

Closing, withdrawing margin and withdrawing liquidity read only the chain, never the indexer,
so they work while it is down. Vault history charts come from the indexer and are left out
without it.
Every transaction is simulated before the wallet is asked to sign, and a refusal is explained
from the contract's own error.

## Wallets

Browser wallets only, found through the standard wallet discovery event. No third-party relay or
project ID is used. Pages show markets and prices without a wallet.
