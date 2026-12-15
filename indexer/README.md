# Indexer

Reads every event the Okean Perps contracts emit on one chain (Elysium testnet 99801, Elysium
mainnet 99901, Robinhood Chain mainnet 4663 or Robinhood Chain testnet 46630), from the block they were deployed at, and serves
it over a read-only HTTP API: markets and their stats, trades, price candles, liquidations,
funding, positions, account history, the vaults, a live activity feed across every market,
each market's fee earnings and, on the testnets, the rune launcher's runes. The routes and types are in [API.md](API.md).

Routes, all `GET`:

- `/v1/health`
- `/v1/activity`: launches, trades and liquidations across every market, and rune etches,
  mint-outs and rune perp markets opening, newest first
- `/v1/runes`: every rune for the mint board (name, symbol, terms, mints, minters, status, when
  its market opens, its market), newest first; `/v1/runes/:id`: one rune with its seal, market,
  creator fees, refunds and latest mints
- `/v1/earnings`, `/v1/markets/:market/earnings`: trading fees to the vault, insurance, treasury
  and creator, all time and over the last 24 hours, and the creator's claimed and unclaimed fees
- `/v1/markets`, `/v1/markets/:market`, and its `trades`, `candles`, `liquidations`, `funding`,
  `vault/history` and `vault/flows`
- `/v1/liquidations`
- `/v1/pools`, `/v1/pools/:pool`
- `/v1/accounts/:account/positions`, `/history` and `/vault`

It holds no keys and no funds and never sends a transaction. Anyone can run their own copy.

On a testnet whose deployments file lists `contracts.RuneLauncher`, the launcher's events
(`Etched`, `Minted`, `Sealed`, `Refunded`, `MarketOpened`, `CreatorFeesForwarded`) are indexed
too, from their own cursor: a launcher added to the file after the rest was indexed is read from
the deploy block on the next start, with no rebuild, and the rune routes answer 503 until it has
caught up. Without a launcher they answer with no runes.

## Run it

Needs Node 24 and Foundry (for the contract ABIs). The index is kept with Node's built-in SQLite,
so nothing native is compiled on install.

```
cd contracts
forge build
cd ../indexer
cp .env.example .env
npm ci
npm run build
npm start
```

`CHAIN_ID` picks the chain: `99801` for Elysium testnet (the default), `99901` for Elysium
mainnet, `4663` for Robinhood Chain mainnet or `46630` for Robinhood Chain testnet. Set `RPC_URL` in `.env` to an RPC for that chain
that serves `eth_getLogs` and `eth_call`. Contract addresses and the deploy block come from
`deployments/<CHAIN_ID>.json`, written by the contracts deploy script; the ABIs come from the Foundry build output in `contracts/out`, so
nothing is copied by hand. The indexer checks that the RPC and the deployments file are both for
`CHAIN_ID` before it starts. Each chain keeps its own database file.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CHAIN_ID` | `99801` | `99801` (Elysium testnet), `99901` (Elysium mainnet), `4663` (Robinhood Chain mainnet) or `46630` (Robinhood Chain testnet). |
| `RPC_URL` | none | RPC for that chain. |
| `DEPLOYMENTS_DIR` | `../deployments` | Folder holding `<CHAIN_ID>.json`: deployed addresses and deploy block. |
| `DATABASE_PATH` | `./data/<CHAIN_ID>.sqlite` | SQLite file holding the index. |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Where the API listens. |
| `POLL_INTERVAL_MS` | `2000` | How often it checks for new blocks. |
| `LOG_RANGE_MAX` | `2000` | Most blocks per log request; halved when the RPC refuses a range. |
| `REORG_DEPTH` | `128` | Deepest reorg it undoes; a deeper one stops indexing. |
| `SNAPSHOT_INTERVAL_S` | `60` | How often market state is re-read between events. |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error`. |
| `RPC_PACE_CALLS`, `RPC_PACE_MS` | `0`, `1000` | At most `RPC_PACE_CALLS` RPC calls every `RPC_PACE_MS`, for a public RPC that refuses faster callers (Elysium's: `3` every `750`). `0` sends calls as fast as they come. |

Logs are JSON lines on stdout, each with an ISO-8601 UTC timestamp. `GET /v1/health` shows how far
it has indexed; the other routes answer `503 not_ready` until it has reached the chain head once:
after a poll that started within `LOG_RANGE_MAX` blocks of the head, not at the end of a long
catch-up, whose head the chain has left behind by then.

Block numbers are each chain's own, as its RPC reports them in logs and headers. On Robinhood
Chain a contract's `block.number` is the parent chain's; the indexer never reads it, and
`deployBlock` in the deployments file is the chain's own block, as the deploy scripts record it.

Nothing it serves or logs describes the machine it runs on. Responses carry no server, software or
version header, and errors are a plain `{ code, message }` without the underlying error or a stack.
Log lines hold no host name or process id, and every time is UTC, whatever the machine's time zone.
Visitors are never recorded: no log line or table holds a remote address or a forwarding header
such as `X-Forwarded-For`, so a proxy in front of it adds nothing either. A system error is logged by its call and code (`open failed (ENOENT)`), not by its message, which
would name a file path. Run it with `TZ=UTC0` all the same, so nothing else in the process uses
local time.

## How it stays correct

- Each block's events, the state read at that block and the progress marker are written in one
  transaction, and every row is keyed by block and log index. A crash or restart resumes where it
  stopped, with no gap and no duplicate.
- Before indexing on, it checks that the last block it wrote is still on the chain. If not, it
  finds the newest block both agree on, deletes everything above it and indexes again.
- Market state (open interest, vault, insurance, price) is read from the contracts at each block
  that changed it, and again every `SNAPSHOT_INTERVAL_S`. On an RPC that does not keep old state,
  only the reads for old blocks are skipped; every event is still indexed. A node's answer that
  the block's state is gone ("missing trie node", "historical state … not available", "state …
  is not available") skips that block's snapshot however recent the block is; any other failure
  is retried for blocks within `REORG_DEPTH` of the head. Once a node has answered so, the
  indexer stops asking it for the state of blocks more than `REORG_DEPTH` below the head, so a
  catch-up does not spend calls on reads the node would refuse.
- Contract constants, such as a market's `WITHDRAWAL_WINDOW`, are read at the latest block,
  never at a historical one: they cannot change, and every node serves the latest state.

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
