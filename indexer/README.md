# Indexer

Reads every event the Okean Perps contracts emit on Elysium testnet (chain 99801), from the block
they were deployed at, and serves it over a read-only HTTP API: markets and their stats, trades,
price candles, liquidations, funding, positions, account history and the vaults. The routes and
types are in [API.md](API.md).

It holds no keys and no funds and never sends a transaction. Anyone can run their own copy.

## Run it

Needs Node 24 and Foundry (for the contract ABIs).

```
cd contracts
forge build
cd ../indexer
cp .env.example .env
npm ci
npm run build
npm start
```

Set `ELYSIUM_TESTNET_RPC_URL` in `.env` to any Elysium testnet RPC that serves `eth_getLogs` and
`eth_call`. Contract addresses and the deploy block come from `deployments/99801.json`, written by
the contracts deploy script; the ABIs come from the Foundry build output in `contracts/out`, so
nothing is copied by hand. The indexer checks that the RPC and the deployments file are both for
chain 99801 before it starts.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ELYSIUM_TESTNET_RPC_URL` | none | Elysium testnet RPC. |
| `DEPLOYMENTS_PATH` | `../deployments/99801.json` | Deployed addresses and deploy block. |
| `DATABASE_PATH` | `./data/indexer.sqlite` | SQLite file holding the index. |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Where the API listens. |
| `POLL_INTERVAL_MS` | `2000` | How often it checks for new blocks. |
| `LOG_RANGE_MAX` | `2000` | Most blocks per log request; halved when the RPC refuses a range. |
| `REORG_DEPTH` | `128` | Deepest reorg it undoes; a deeper one stops indexing. |
| `SNAPSHOT_INTERVAL_S` | `60` | How often market state is re-read between events. |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error`. |

Logs are JSON lines on stdout, each with an ISO-8601 UTC timestamp. `GET /v1/health` shows how far
it has indexed; the other routes answer `503 not_ready` until it has reached the chain head once.

## How it stays correct

- Each block's events, the state read at that block and the progress marker are written in one
  transaction, and every row is keyed by block and log index. A crash or restart resumes where it
  stopped, with no gap and no duplicate.
- Before indexing on, it checks that the last block it wrote is still on the chain. If not, it
  finds the newest block both agree on, deletes everything above it and indexes again.
- Market state (open interest, vault, insurance, price) is read from the contracts at each block
  that changed it, and again every `SNAPSHOT_INTERVAL_S`. On an RPC that does not keep old state,
  only the reads for old blocks are skipped; every event is still indexed.

To rebuild the index from the deploy block, stop the indexer and delete the database file.

## Tests

```
cd contracts && forge build && cd ../indexer
npm test
```

The tests start a local chain with chain id 99801 and a random mnemonic, create every account from
a random key, and deploy the real contracts from the build output; only the DEX pool is the
contracts' own test mock. They launch markets, trade, crash a price into a liquidation, move
liquidity, replace a market, and check the API against the chain, including through a reorg and a
restart.
