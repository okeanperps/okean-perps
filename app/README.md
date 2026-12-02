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

| Variable                              | Purpose                          |
| ------------------------------------- | -------------------------------- |
| `NEXT_PUBLIC_ELYSIUM_TESTNET_RPC_URL` | RPC for Elysium testnet (99801). |

Values are baked into the static build. The chain is defined in `src/lib/chain.ts`. Library chain
lists carry a different chain under the Elysium name, so lint blocks importing them.

Contract addresses come from `deployments/99801.json`, written by the deploy script and checked
against the schema in `src/lib/deployments.ts`.

## Scripts

| Script              | What it does                                        |
| ------------------- | --------------------------------------------------- |
| `npm run dev`       | Local development server                            |
| `npm run build`     | Static build into `out/`                            |
| `npm run lint`      | ESLint and Prettier check                           |
| `npm run typecheck` | Route types and TypeScript check                    |
| `npm test`          | Unit and component tests, including WCAG AA colours |

CI (`.github/workflows/app.yml`) runs lint, typecheck, build and tests on every pull request, and
checks the built site with Lighthouse for performance and accessibility scores of at least 90.

## Wallets

Browser wallets only, found through the standard wallet discovery event. No third-party relay or
project ID is used. Pages show markets and prices without a wallet.
