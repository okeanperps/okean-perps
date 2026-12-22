# Keeper

A bot anyone can run for Okean Perps on Elysium testnet (chain 99801), Elysium mainnet (chain
99901), Robinhood Chain testnet (chain 46630) or Robinhood Chain mainnet (chain 4663). Each chain
is a separate deployment, and one keeper runs on one chain. On every pass it goes through each
market the factory has launched and:

- **pushes the price** when it is due, so markets stay live;
- **liquidates** every account the market reports below maintenance;
- **closes expired positions** on a market whose wind-down has run its course;
- **settles funding** for accounts whose funding debt has grown large against their margin.

On the testnets it also moves runes on, when the deployments file lists a rune launcher: it
**seals** every rune that has minted out, and **opens the perp market** of every sealed rune once
the market factory takes it.

The keeper holds no user funds and has no special rights. Every action is a public function any
account can call, and liquidations pay their caller a bounty on-chain. This keeper is one runner
among many. Closing a position and withdrawing never depend on it.

## How it works

- **Markets** come from the factory (`marketCount`, `marketAt`). The factory address and deploy
  block come from `deployments/<CHAIN_ID>.json`. Markets that were replaced stay listed and stay
  watched.
- **Accounts** come from each market's `PositionChanged` events, read in block ranges from the
  deploy block. The last 20 blocks are read again on every pass, so a reorganised block is
  corrected. There is no private list.
- **Startup order.** The pass loop starts as soon as the markets are found, and each pass pushes
  every due price first, so no market goes close-only while the keeper starts. A market's
  account list is read in the background between passes: one block range per request, with
  `SCAN_PAUSE_MS` between requests, never longer than the time between two passes, so a pass
  always starts on time. A market within one range of the head is read inside the pass instead.
  Liquidations, funding settles and expired closes on a market wait until its scan has reached
  the head once (`market_scan_done`); its price keeps being pushed meanwhile. When the RPC refuses
  a scan request (a rate limit, say), the scan pauses for 2 seconds, doubling up to a minute, and
  logs `scan_backoff`; it is not a market error.
- **Scan cache.** Each market's scanned block and its accounts are kept in a small JSON file,
  `SCAN_CACHE_FILE` (by default `scan-cache/<CHAIN_ID>.json` in the keeper folder; never
  committed). It records the chain, the factory and the time it was written, in UTC, and is
  written atomically (a temporary file renamed over it): during the scan at most every 30
  seconds, when a market's scan finishes, and at a clean stop. On start the keeper reads it, and
  if it is for the same chain and factory, each market's scan resumes from the saved block less
  the 20-block overlap, usually a single range, read in the first pass. A missing file, or one
  for another chain or factory (`scan_cache_ignored`), means a full scan from the deploy block in
  the background, as above. Point `SCAN_CACHE_FILE` next to the keeper's logs to keep it with
  them.
- **Price pushes.** A push is sent once the adapter's minimum interval (30 s for pool prices) has
  passed and the price is older than `PRICE_ACTIVE_AGE` on a market with open interest, or
  `PRICE_IDLE_AGE` on any market. The idle age keeps idle markets from going close-only at 10
  minutes. It is sent only if the adapter would accept it.
- **Liquidations.** For each account with a position, the keeper reads `isLiquidatable`. If true,
  it calls `liquidate`. The market decides the cut: back to the tier's target first, and in full
  only when a cut is not enough. An account still below maintenance afterwards is cut again on
  the next pass. While a market's price is paused, the keeper sends nothing on it, because the
  market does not liquidate on a dead price.
- **Wind-down.** A market's creator can wind it down: it turns close-only, and seven days
  later anyone may close any position left with `closeExpired`. Once `closeExpiredOpensAt` is
  set and has passed, the keeper calls `closeExpired` for every account with a position, after
  that pass's liquidations, so an account below maintenance is liquidated first. The close is
  the holder's own close without fees, and it pays the caller nothing. While the market's price
  is paused, the keeper does not close positions either, so none is closed at a dead price.
- **Funding.** Funding settles on every touch, so no crank is needed. The keeper only settles an
  account whose pending funding debt has reached `FUNDING_SETTLE_BPS` of its margin. That writes
  the debt into its margin early.

- **Runes** (testnets 46630 and 99801 only, with `contracts.RuneLauncher` in the deployments
  file). After the markets, each pass reads the launcher's `runeCount` and the `status` of every
  rune not yet open or failed. A minted-out rune gets `seal`; a sealed rune whose `opensAt` has
  passed gets `openMarket`, which opens its Guarded market through the factory's own checks.
  Both are public calls anyone may make, sent from the keeper's own account and simulated first.
  While the factory still refuses a market (its pool's price history is not 30 minutes long yet,
  say), the rune is skipped quietly: `rune_waiting` is logged once per reason, not on every pass.
  Runes whose market is open or whose mint failed are not read again. On any other chain the
  keeper never calls the launcher. A rune market opened this way is found and kept like any
  other from the next pass.

## Safety

- **Simulated first.** Every transaction is simulated against the latest block. If the
  simulation reverts, nothing is sent, and the reason is logged as `skipped`.
- **Fee cap.** If the base fee plus tip is above `MAX_FEE_GWEI`, nothing is sent and
  `gas_above_cap` is logged. The fee paid never exceeds the cap.
- **Gas.** The gas limit is the estimate plus 20%.
- **Nonces.** One transaction is in flight at a time. The nonce is tracked locally and re-read
  from the chain after a nonce error (with one retry) or after a receipt that does not arrive in
  time.
- **RPC outages.** Reads are retried with exponential backoff and jitter, from 1 s up to 60 s.
- **Isolation.** Each market runs on its own, so a market that keeps failing is logged as
  `market_error` and the others carry on.
- **The key.** `KEEPER_PRIVATE_KEY` is read from `.env` only and signs locally. It is never
  logged: secret-named fields are dropped, and the key's value is masked in every line.
- **Dry run.** `--dry-run` needs no key, simulates everything, logs `would_send`, and sends
  nothing.

Run it from a dedicated account that holds only the chain's gas token (HYPE on Elysium, ETH on
Robinhood Chain), never a personal wallet.

## Demo prices

On the two demo networks, Robinhood Chain testnet (46630) and Elysium testnet (99801), the demo
markets price from test pools that nobody else trades in. With `DEMO_PRICES=1`, the keeper makes
small automated swaps in those pools so their prices move: every `DEMO_PRICE_INTERVAL_S`, one
swap in each demo market's pool. Each price follows a gentle random walk that pulls back towards
its starting price. Most moves are a few tenths of a percent, each is at most a quarter of the
price adapter's per-update cap, and the price stays within about 1.5% of the start, inside the
launch's liquidity. These are testnet prices, moved on purpose; they say nothing about any
market.

- **Testnets only.** The mode refuses to start on any other chain, including the mainnets 4663
  and 99901.
- **The demo markets** are the pools the deployer account launched with the test token launcher
  that have a market. Pools, tiers and caps are read from `deployments/<CHAIN_ID>.json` and the
  chain; no address is built in.
- **The deployer account** sends the swaps, with its key in `DEMO_PRICES_PRIVATE_KEY`, read and
  masked like the keeper's own. Up-moves spend the test dollar (tUSDG on Robinhood Chain, tUSDC
  on Elysium) and down-moves the launched token, so a round costs little more than pool fees and
  gas.
- **Balances** are checked before each round. When gas, test dollars or a token run short, the
  round is skipped with a `demo_low_balance` warning, and the keeper carries on. The test-dollar
  faucet is claimed once a day when the balance falls below 5,000.
- **Pacing.** The rounds run between the keeper's passes, never alongside them, on the same
  connection, with a 2-second pause between pools. Reads are retried with the same backoff.

A swap uses about 130,000 gas, an approval about 47,000, once per token.

## Run it

Needs Node 22 or later and [Foundry](https://getfoundry.sh) for the contract build output the
ABIs come from.

```
cd contracts && forge build && cd ../keeper
npm ci
npm run gen-abis
npm run build
cp .env.example .env
```

Fill in `.env`:
- `CHAIN_ID`: 99801 for Elysium testnet, 99901 for Elysium mainnet, 46630 for Robinhood Chain
  testnet, 4663 for Robinhood Chain mainnet
- `RPC_URL`: an RPC for that chain; on Elysium, `https://testnet-rpc.elysium.kinetiq.xyz` for
  testnet and `https://rpc.elysium.kinetiq.xyz` for mainnet; on Robinhood Chain,
  `https://rpc.testnet.chain.robinhood.com` for testnet and
  `https://rpc.mainnet.chain.robinhood.com` for mainnet
- `MAX_FEE_GWEI`
- `KEEPER_PRIVATE_KEY`: a new account funded with the chain's gas token (on Elysium testnet,
  from the Elysium testnet faucet)

Then start it:

```
npm start -- --dry-run --once
npm start
```

`--once` runs a single pass and exits. Stop a running keeper with Ctrl+C; it finishes the current
pass first.

| Setting | Default | Meaning |
| --- | --- | --- |
| `RPC_URL` | required | RPC URL; the keeper checks it serves `CHAIN_ID` |
| `MAX_FEE_GWEI` | required | Highest fee per gas paid, in gwei |
| `KEEPER_PRIVATE_KEY` | required unless `--dry-run` | The keeper account's key |
| `KEEPER_ADDRESS` | random | Address simulations use in a dry run |
| `CHAIN_ID` | 99801 | Chain to run on: 99801 (Elysium testnet), 99901 (Elysium mainnet), 46630 (Robinhood Chain testnet) or 4663 (Robinhood Chain mainnet); any other is refused |
| `DEPLOYMENTS_FILE` | `deployments/<CHAIN_ID>.json` | Deployed addresses and deploy block |
| `POLL_INTERVAL_MS` | 5000 | Pause between passes |
| `PRICE_ACTIVE_AGE` | 60 | Seconds after which a market with open interest gets a price push |
| `PRICE_IDLE_AGE` | 300 | Seconds after which any market gets a price push |
| `FUNDING_SETTLE_BPS` | 2000 | Settle once funding owed reaches this share of margin (basis points); 0 turns it off |
| `LOG_RANGE` | 2000 | Blocks per event request |
| `REORG_OVERLAP` | 20 | Blocks read again on every pass |
| `RECEIPT_TIMEOUT_MS` | 60000 | Wait for a receipt before re-reading the nonce |
| `RPC_RETRIES` | 5 | Retries of a failed RPC read |
| `RPC_RETRY_BASE_MS` / `RPC_RETRY_MAX_MS` | 1000 / 60000 | Backoff range |
| `SCAN_CACHE_FILE` | `scan-cache/<CHAIN_ID>.json` | Where the account scan's progress is kept across restarts |
| `SCAN_PAUSE_MS` | 1000 | Pause between two background scan requests |
| `DEMO_PRICES` | 0 | 1 turns on demo price moves; testnets 46630 and 99801 only |
| `DEMO_PRICE_INTERVAL_S` | 600 on 46630, 900 on 99801 | Seconds between demo rounds, at least 60 |
| `DEMO_PRICES_PRIVATE_KEY` | required with `DEMO_PRICES=1` | The testnet deployer account's key |

## Cost

Gas used per action, measured on the contracts in this repository in the keeper's tests:

| Action | Gas |
| --- | --- |
| Price push (`update`) | about 66,000; up to about 207,000 |
| Partial liquidation | 240,000 to 360,000 |
| Full liquidation | about 283,000 |
| Funding settle | 174,000 to 277,000 |
| Expired close (`closeExpired`) | 202,000 to 238,000 |

The cost is gas times the fee per gas paid, which is at most `MAX_FEE_GWEI`, in the chain's gas
token: HYPE on Elysium, ETH on Robinhood Chain. The figures below are in HYPE at 1 gwei; on
Robinhood Chain read them as ETH at that chain's fee. At 1 gwei, a price push costs about
0.000066 HYPE.

Price pushes are the steady cost, per market per day at the defaults:
- a market with open interest gets one push a minute, 1,440 a day: about 95 million gas, or
  0.095 HYPE at 1 gwei;
- an idle market gets one every 5 minutes, 288 a day: about 19 million gas, or 0.019 HYPE at 1 gwei.

Raise `PRICE_ACTIVE_AGE` or `PRICE_IDLE_AGE` to push less often. Any account can push prices, so
other runners share the work.

A liquidation pays its caller half of the 1% liquidation fee, up to 100 USDC. If the account
cannot pay the fee, the caller gets the fee that was due (1% of the closed size's value at the
mark), at most 5 USDC, from insurance when insurance holds it; a small account pays less than
5 USDC. Expired closes, funding settles and price pushes pay nothing.

## Logs

One JSON object per line on stdout, with `time` in UTC:

```
{"time":"2026-12-03T10:00:00.000Z","level":"info","event":"liquidated","market":"0x…","account":"0x…","tx":"0x…","gasUsed":"283000","sizeClosed":"…","sizeLeft":"0","bounty":"…"}
```

| Event | Meaning |
| --- | --- |
| `start`, `stop` | Keeper address, balance and settings; clean stop |
| `market_added` | A market the factory launched is now watched |
| `price_pushed`, `liquidated`, `expired_closed`, `funding_settled` | A confirmed transaction, with its hash and gas used |
| `skipped` | The simulation reverted, so nothing was sent; with the reason |
| `would_send` | Dry run: what would have been sent |
| `price_paused`, `price_resumed` | A market's price passed its age limit, or came back |
| `gas_above_cap` | The fee is above `MAX_FEE_GWEI`; nothing was sent |
| `tx_reverted`, `tx_pending` | A sent transaction reverted after all, or its receipt is late |
| `nonce_reset`, `rpc_retry` | Recovery from a nonce error or a failed RPC call |
| `market_error`, `discovery_error`, `pass_error` | A market, the market list or a whole pass failed; the keeper carries on |
| `pass_done` | Block and counts for the pass |
| `scan_cache_loaded`, `scan_cache_missing`, `scan_cache_ignored`, `scan_cache_error` | The scan cache read at start (or not, and why); a failed write |
| `market_scan_resumed` | A market's scan resumes from the cache, with the first block it reads |
| `market_scan_progress`, `market_scan_done` | A market's background scan, every 30 seconds and when it reaches the head |
| `scan_backoff`, `market_scan_error` | The RPC refused a scan request and the scan pauses; a market's scan request failed otherwise |
| `rune_sealed`, `rune_market_opened` | A rune sealed, or its perp market opened; with the rune id, hash and gas used |
| `rune_waiting`, `rune_error` | A due rune step the chain still refuses, logged once per reason; the rune steps failed this pass |
| `demo_pools` | Demo price moves: the demo pools found, with each walk's bound and largest step |
| `demo_swap` | One demo swap: pool, direction, size, price before and after |
| `demo_allowance_set`, `demo_faucet_claimed` | The router given an allowance for a token; the test-dollar faucet claimed |
| `demo_low_balance`, `demo_no_pools`, `demo_error` | A demo round skipped or failed; the keeper carries on |

## Tests

```
npm test
```

Unit tests cover settings, logging, backoff, the fee cap, nonce recovery, the push and settle
rules, and when expired positions are closed. The chain tests start a local anvil node, create every key at random, and deploy the
real factory, markets, price adapters and test USDC from the Foundry build output. The DEX pool
is the contracts' own test stand-in, since there is no DEX on a local node. They cover:
- a price crash that is liquidated;
- a slow slide that gets a partial cut first;
- a healthy account that is left alone;
- a paused price that is respected;
- a failing market that does not stop the others;
- a funding settle;
- a wound-down market: nothing is closed before `closeExpired` opens; after it, an account
  below maintenance is liquidated first and every position left is closed;
- a dry run that sends nothing;
- a start without a scan cache that pushes a due price in the first pass, before the account
  scan from the deploy block ends, and liquidations that wait for that scan;
- a restart from the cache that pushes a due price first and reads only the blocks since the
  saved one, and a cache for another chain or factory that is ignored.

Unit tests also cover the scan cache file (UTC, atomic, refused for another chain or factory)
and the scan's backoff on a rate-limited RPC.

Unit tests for runes cover when a step is due, the seal and market opening sent from the
keeper's account with their log lines, the quiet skip when nothing is due or the factory still
refuses, and the refusal on a mainnet.

Unit tests for demo prices cover the walk (it stays in bounds and under the per-update cap),
the refusal on every chain but the two testnets, and the skip when a balance is low.
