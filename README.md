# Okean Perps

Permissionless perpetual markets for tokens on Robinhood Chain and Elysium.

Anyone can open a market for a token with a qualifying Uniswap v3 pool, choosing from fixed risk tiers. Prices are time-averaged and capped, and every market has its own vault and insurance fund. Each network is its own deployment, with its own contracts and its own dollar stablecoin for margin; nothing is bridged between them:

- **Robinhood Chain** (testnet 46630, mainnet 4663): USDG margin, gas in ETH.
- **Elysium** (testnet 99801, mainnet 99901): USDC margin, gas in HYPE.

Website: [okeanperps.com](https://www.okeanperps.com) · X: [@okeanperps](https://x.com/okeanperps)

## Contracts

Solidity, built and tested with Foundry, in `contracts/`.

```
cd contracts
npm ci --ignore-scripts
forge build
forge test
```

`npm ci` fetches only the pinned Uniswap v3 and WETH9 build artifacts the deploy scripts and their
tests deploy from (`contracts/package.json`); nothing from them is compiled into our contracts.

| Contract | Purpose |
| --- | --- |
| `src/test-tokens/TestUSDC.sol` | USDC stand-in for Elysium testnet: 6 decimals, 25,000 tUSDC per faucet claim, one claim per address per day. The deployer receives a one-time seed of 69,000 tUSDC at deployment, for three demo launches and their stakes. No owner, no other mint |
| `src/test-tokens/TestTokenLauncher.sol` | Testnet only. One transaction: a fresh test token (1,000,000 supply), its tUSDC pool on the Uniswap v3 factory the market factory accepts (0.3% fee), opened at about 1 tUSDC per token, one position 360 ticks (about 3.7%) either side of that price paid with up to 21,000 of the caller's tUSDC, the rest of the supply to the caller, and the pool registered with the market factory. The position is locked for good: the launcher cannot remove or collect it. A market then launches through the market factory's own checks, like any other |
| `src/test-tokens/TestUSDG.sol` | USDG stand-in for Robinhood Chain testnet: TestUSDC under the name tUSDG, with the same 6 decimals, faucet, cooldown and deployer seed |
| `src/test-tokens/TestToken.sol` | The launcher's test token: 18 decimals, fixed supply, no owner |
| `src/config/ElysiumChains.sol` | Elysium chain IDs (testnet 99801, mainnet 99901) |
| `src/config/RobinhoodChains.sol` | Robinhood Chain IDs (testnet 46630, mainnet 4663) |
| `src/pricing/PoolTwapAdapter.sol` | Prices a token from its pinned stablecoin pool on the chain's Uniswap v3 (USDC on Elysium, USDG on Robinhood Chain): 30-minute average mark, trades within 2% of the 5-minute average, never spot. Also reports the open interest the pool's depth supports now, from the last 30 minutes' average tick and liquidity, never above the lowest depth any call recorded over the last 30 to 35 minutes. Every update() call records the cost at the thinner side within 2% of the price, up or down, so liquidity pulled from one side stops opens at the next call, and liquidity added for one transaction cannot raise the cap |
| `src/pricing/PoolDepth.sol` | USDC it takes to move a pool's price 2%, from the pool's own time-weighted tick and liquidity readings |
| `src/pricing/PoolBand.sol` | The thinnest liquidity within 2% of a pool's time-weighted tick, up or down, from the pool's tick table. Valued at the mean price, a 2% push down costs what a 2% push up costs for the same liquidity, so the lower of the two is the cost at the thinner side. It only ever lowers the time-weighted reading. At the factory's minimum tick spacing of 10 the band holds at most 40 boundaries, within the 64 it reads, so dust positions cannot make it unreadable. A linked library, so the walk exists once on chain |
| `src/pricing/HyperCoreAdapter.sol` | Prices an asset from HyperCore: readings at most 2 seconds old, oracle and mark within 1% |
| `src/pricing/CappedPriceAdapter.sol` | Rules every adapter shares: pinned source, per-update move cap (0.5% to 10%, never off), one update per interval, close-only and paused states as prices age |
| `src/pricing/PricingConstants.sol` | Fixed pricing limits |
| `src/pricing/TickPrice.sol` | Pool tick to USDC price, 18 decimals |
| `src/market/PerpMarket.sol` | One perpetual market: stablecoin margin (USDC on Elysium, USDG on Robinhood Chain), one net position per account, fills at the worse of mark and entry reference, lazy funding, skew fee, leverage stepping down as skew nears its cap, no self-trades. A close realizes profit only while the price is live and the reference readable, so nobody profits from a stale mark. Prices count at most 1e12 USDC per token and each side holds at most 1e22 tokens, so no amount can overflow and exit never bricks. Opens and size increases stop while open interest is above the lower of the cap set at launch and the live cap from the pool's depth; reducing and closing never do. Anyone can liquidate an account below maintenance at the mark: the position is cut back to the tier's target before it is closed in full, fills at the price the trader's own close would get, and pays a 1% fee, half to the caller (up to 100 USDC) and half to insurance; an account that cannot pay the fee earns its caller the fee that was due, at most 5 USDC, from insurance when insurance holds it. Liquidations stop while the price is paused. The creator can start a one-way wind-down: the market turns close-only (no opens, size increases or liquidity deposits; closes, margin and liquidity withdrawals and liquidations go on), and seven days later anyone can close any position left with `closeExpired`, exactly as its own close would but without fees or bounty, so the stake can leave once open interest is zero. Read-only views report each side's leverage limit at the current skew, the hourly funding rate, and the liquidation price of an account or of a position before it is opened |
| `src/market/MarketVault.sol` | Each market's capital, held in the market itself: creator first-loss stake (locked while positions are open), liquidity shares priced at a value that ignores unrealized trader losses on exit, withdrawals after a 24 h cooldown and capped by the capital backing open skew, shares written off when the liquidity they own has fallen to zero so the next deposit is priced as the first, an insurance fund, and the fee split (50% vault, 20% insurance until it holds 5% of open interest, 20% treasury, 10% creator). Losses fall on margin, then insurance, then the creator stake, then liquidity, then a haircut on winners shown on-chain |
| `src/market/MarketTiers.sol` | Preset risk tiers (Guarded, Standard); markets take a tier, never raw risk numbers |
| `src/factory/MarketFactory.sol` | Lets anyone launch a market on a preset tier for a token with a Uniswap v3 pool against the chain's stablecoin (USDC on Elysium, USDG on Robinhood Chain). The pool is registered first and watched for the tier's age (24 hours Guarded, 7 days Standard); then it must be a pool the DEX deployed, with a tick spacing of at least 10, 30 minutes of price history and enough depth (10,000 or 50,000 USDC to move its price 2%, up or down, whichever costs less, so a pool with liquidity on only one side of its price cannot launch). The factory deploys the price adapter with the pool pinned and the market, with an open-interest cap of 25% (Guarded) or 50% (Standard) of that cost. The creator stakes the tier's minimum in the same transaction. One market per pool; it can be replaced only once inactive (stake below its tier's minimum, no open interest), and the old market stays listed. No owner, no admin. `tierParams` reports each tier's presets for apps to read |
| `src/factory/MarketDeployer.sol` | Holds the market's creation code for its factory, which deploys markets and seeds their creator stake through it |
| `src/market/MarketMath.sol` | Market maths; every amount rounds against the trader |
| `src/mocks/MockHyperCorePrices.sol` | HyperCore price stand-in until the precompile is live; deploys only on Elysium testnet or a local test chain |
| `src/runes/RuneLauncher.sol` | Runes-style launches that end in a perp market (testnets only for now). Anyone etches a rune: a name of 1 to 26 letters A-Z with optional single spacers `•` between letters, unique by its letters alone, a symbol of 1 to 6 characters, and fixed terms (tokens and price per mint, mint cap, a UTC mint window, an optional per-wallet cap and a premine of up to 10% of the minted supply for the etcher). Terms are refused unless the raise, less the Guarded creator stake, seeds a pool deep enough for the factory's Guarded depth check at the mint price, computed from the factory's own tier numbers, and unless the market's price adapter can quote that price. Anyone mints at the mint price in the chain's stablecoin within the window. Minted out, anyone seals the rune: the raise less the stake seeds one position at least 360 ticks either side of the mint price on the 0.3% pool, opened at the mint price and locked for good; the premine is minted, the supply fixed and the pool registered, starting the 24-hour watch. Then anyone opens its Guarded market with the reserved stake. If the window ends first, every holder burns their tokens for the mint price back and the premine never exists. No owner, no admin, no pause, no upgrade |
| `src/runes/RuneToken.sol` | A rune's token: 18 decimals, minted and burned only by the launcher and only until the seal, which fixes the supply. Until then no transfer into the rune's pool but the launcher's seed, and the market factory cannot read its decimals, so nobody can register the pool before it is seeded |
| `src/runes/RuneMarketCreator.sol` | The creator of one rune's market. It can never request or withdraw the stake, add to it or wind the market down; it only passes the market's creator fees to the etcher when the etcher claims them through the launcher. Fees claimed on the market directly wait here for the etcher |
| `src/runes/RuneSeed.sol` | A rune's pool seed from its terms: open price, range and liquidity, and the cost to move that pool's price 2% |
| `src/runes/RuneNames.sol` | Rune name and symbol rules |
| `src/quantum/QuantumAccount.sol` | Quantum account (testnets only for now): a per-user wallet that trades on these markets, where funds leave only through `execute`, signed with a hash-based, post-quantum one-time signature (OQA1: WOTS+ keys as the 1024 leaves of a Merkle tree) and checked on-chain against the account's root. The signature covers the chain, the account, its current tree, the leaf, the call and the gas the call gets; the call gets exactly that gas, or the transaction reverts before it and can be sent again. Each signature spends the next leaf for good, even if its call fails; the last leaf may only make a plain rotate to a new tree, and rotate refuses a zero root and any root or public seed the account has ever had. A signed gas above `MAX_CALL_GAS` is refused, so every signed message can fit a block. The everyday key, an ordinary account key, may only deposit, trade, settle funding and withdraw in markets the account has allowed through `execute`, and approve the margin token to them; deposits count against a daily cap that resets at 00:00 UTC, and whatever it withdraws comes back to the account. The cap limits new deposits only: money already in allowed markets can still be lost through trades made with the everyday key. The account protects the funds it holds; the chain's own accounts still use ordinary elliptic-curve keys. No owner, no admin, no upgrade, no pause |
| `src/quantum/QuantumAccountFactory.sol` | Makes quantum accounts as minimal clones at addresses fixed by their key tree alone (CREATE2 over the public seed and root), so a tree backs exactly one account; creating an existing account returns it unchanged. Bound to one market factory. No owner |
| `src/quantum/QuantumSignature.sol` | Verifies OQA1 signatures: 67 chains of 15 keccak256 steps, the leaf, and a 10-level path to the root |
| `script/DeployQuantumAccounts.s.sol` | Deploys the quantum account factory beside a testnet deployment and adds it to `deployments/99801.json` or `deployments/46630.json` |
| `script/DeployRuneLauncher.s.sol` | Deploys the rune launcher beside a testnet deployment and adds it to `deployments/99801.json` or `deployments/46630.json`; refuses every other chain |
| `script/DeployTestnet.s.sol` | Deploys everything to Elysium testnet or Robinhood Chain testnet, refusing every other chain, funds the keeper, checks the deployment and writes `deployments/99801.json` or `deployments/46630.json` |
| `script/ChainBlock.sol` | The chain's own block number for `deployBlock`: on Robinhood Chain `block.number` is the parent chain's, so it is read from the chain's system contract |
| `script/VerifyUniswapV3.s.sol` | Read-only: checks the deployed Uniswap v3 factory, SwapRouter and wrapped gas token against their pinned packages, and that every launched pool is the factory's own |
| `script/SeedDemoMarkets.s.sol` | Launches the three demo test tokens, then their Guarded markets a day later |
| `script/DeployMainnet.s.sol` | Deploys the market deployer and market factory to Elysium mainnet, refusing every other chain, after checking Uniswap's official v3 factory and USDC on-chain; writes `deployments/99901.json` |
| `script/ElysiumMainnet.sol` | Elysium mainnet's third-party addresses, each with its official source |
| `script/DeployRobinhood.s.sol` | Deploys the market deployer and market factory to Robinhood Chain mainnet, refusing every other chain, after checking Uniswap's official v3 factory and USDG on-chain; writes `deployments/4663.json` |
| `script/RobinhoodMainnet.sol` | Robinhood Chain's chain ID and third-party addresses, each with its official source |

## Testnet deployment

Elysium testnet (chain 99801, gas in HYPE, tUSDC margin) and Robinhood Chain testnet (chain 46630,
gas in ETH, tUSDG margin), each a separate deployment of the same contracts. The deployer,
treasury and keeper are dedicated project accounts; their keys live only in `contracts/.env`.
`KEEPER_FUNDING_WEI` is paid in the chain's gas token.

```
cd contracts
npm ci --ignore-scripts
cp .env.example .env    # fill in every value
source .env
forge script script/DeployTestnet.s.sol --rpc-url elysium_testnet --broadcast --sender $DEPLOYER_ADDRESS
forge script script/VerifyUniswapV3.s.sol --rpc-url elysium_testnet
```

For Robinhood Chain testnet, use `--rpc-url robinhood_testnet` in each command.

`--sender` must be the deployer: the linked price libraries are deployed from it. The deploy
writes `deployments/99801.json` or `deployments/46630.json` (schema in `deployments/README.md`), which the keeper, indexer and
app read.

**Uniswap v3 on testnet.** Uniswap publishes no v3 deployment for either testnet, so the deploy
puts up our own copies of the official, unmodified contracts, straight from their pinned npm
packages: `UniswapV3Factory` from `@uniswap/v3-core` 1.0.0 and `SwapRouter` from
`@uniswap/v3-periphery` 1.0.0. The wrapped gas token for the router (wrapped HYPE or wrapped ETH) is the `WETH9` contract from
`@uniswap/v2-periphery` 1.1.0-beta.0 (Uniswap's packaged WETH9 build). Nothing is recompiled: the
creation code is pinned by hash in `script/UniswapV3Artifacts.sol`, and the deployed code is
checked against each package's runtime code, by the deploy itself and by `VerifyUniswapV3`
anyone can rerun. The factory's owner is set to zero, so no fee tier or protocol fee can be added.
On mainnet the protocol uses Uniswap's official v3 factory on each chain instead.

**Faucet.** Call `claim()` on TestUSDC (or TestUSDG): 25,000 tUSDC (or tUSDG), once a day per address.
On Robinhood Chain testnet, read tUSDG for tUSDC below.

**Launch a test token.** Approve 21,000 tUSDC to the TestTokenLauncher and call `launch()`. After
24 hours, approve the Guarded stake (2,000 tUSDC) to the MarketFactory and call
`createMarket(pool, 0, 2000000000)`. A launched pool moves about 11,700 tUSDC per 2%: Guarded
only. If its 30-minute average price drifts more than about 1.6% from the launch price, an edge of
the launched position enters the 2% band the market reads, and opens stop until the price comes
back or someone adds liquidity around it; closes never stop.

**Demo markets.** From the deployer, with its seed:

```
forge script script/SeedDemoMarkets.s.sol --sig "launch()" --rpc-url elysium_testnet --broadcast --sender $DEPLOYER_ADDRESS
# 24 hours later
forge script script/SeedDemoMarkets.s.sol --sig "create()" --rpc-url elysium_testnet --broadcast --sender $DEPLOYER_ADDRESS
```

Demo markets are found from the market factory like any other; they are not listed in the
deployments file.

**Demo prices.** On the demo networks, nobody else trades in the demo markets' test pools. Their
prices move only because the keeper, when run with `DEMO_PRICES=1`, makes small automated swaps in
those pools from the deployer account. This is testnet only: the mode refuses every other chain.
See [keeper/README.md](keeper/README.md#demo-prices).

## Mainnet deployment

Elysium mainnet (chain 99901), a separate deployment with its own contracts and accounts. The deploy puts up the market deployer and the market
factory, with its linked pool band library, and nothing else: no test tokens, no launcher, no
HyperCore stand-in, no demo markets. The deployer and treasury are
their own dedicated accounts, set as `MAINNET_*` in `contracts/.env`.

```
cd contracts
source .env
forge script script/DeployMainnet.s.sol --rpc-url elysium_mainnet --broadcast --sender $MAINNET_DEPLOYER_ADDRESS
```

It uses, and checks on-chain before deploying anything:

- **Uniswap v3 factory** `0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f`, from Uniswap's
  [Elysium v3 deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-elysium-deployments).
  Its code must match the `@uniswap/v3-core` 1.0.0 runtime code, as on testnet.
- **USDC** `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65`, the canonical USDC in Elysium's
  [contract addresses](https://elysium.kinetiq.xyz/docs/contract-addresses). Other tokens named
  USDC exist on Elysium; only this one is accepted. It must have 6 decimals and be the ERC-20
  gateway's representation of
  [USDC on HyperEVM](https://developers.circle.com/stablecoins/usdc-contract-addresses).

The deploy writes `deployments/99901.json`. Test it against a fork of mainnet:

```
forge test --fork-url $ELYSIUM_MAINNET_RPC_URL --match-path test/script/DeployMainnet.t.sol
```

Without a fork, the fork tests are skipped.

## Robinhood Chain deployment

Robinhood Chain mainnet (chain 4663), a separate deployment with its own contracts and
accounts; gas is paid in ETH and nothing is bridged between chains. As on Elysium mainnet, the
deploy puts up only the market deployer and the market factory, with its linked pool band
library. The deployer and treasury are their own dedicated accounts, set as `ROBINHOOD_*` in
`contracts/.env`.

```
cd contracts
source .env
forge script script/DeployRobinhood.s.sol --rpc-url robinhood_mainnet --broadcast --sender $ROBINHOOD_DEPLOYER_ADDRESS
```

It uses, and checks on-chain before deploying anything:

- **Uniswap v3 factory** `0x1f7d7550B1b028f7571E69A784071F0205FD2EfA`, from Uniswap's
  [Robinhood Chain v3 deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-robinhood-chain-deployments).
  Its code must match the `@uniswap/v3-core` 1.0.0 runtime code.
- **USDG** `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, the dollar stablecoin in Robinhood
  Chain's [token contracts](https://docs.robinhood.com/chain/contracts), margin and pool quote
  for every market. Other tokens named USDG or USDC exist on the chain; only this one is
  accepted. It must have 6 decimals.

The deploy writes `deployments/4663.json`. Test it against a fork:

```
forge test --fork-url $ROBINHOOD_MAINNET_RPC_URL --match-path test/script/DeployRobinhood.t.sol
```

## Keeper

`keeper/` pushes prices, settles funding, liquidates accounts below maintenance and closes positions left on expired wind-downs on every market; anyone can run it. See [keeper/README.md](keeper/README.md).

## Indexer

Indexes every market event on Elysium or Robinhood Chain and serves it over a read-only HTTP API: see [indexer/README.md](indexer/README.md).

## Web app

The web app is a static Next.js site in `app/`; see `app/README.md`.

## Security tests

Every security rule has a Foundry invariant test, and parts of the maths are proven symbolically:

| Test | What it checks |
| --- | --- |
| `test/market/PerpMarketInvariants.t.sol` | No value created, vault loss bounded, winners never overpaid, funding zero-sum, no self-trades, exit always open, markets sealed from each other; a second run of every invariant with the wind-down and `closeExpired` in play |
| `test/market/WindDown.t.sol` | The wind-down: creator only and once, close-only afterwards, `closeExpired` refused before seven days and equal to the account's own close without fees after them, and a matched long and short no longer holding the stake |
| `test/pricing/PriceAdapterInvariants.t.sol` | Price source pinned, circuit breaker never below its minimum |
| `test/factory/MarketFactoryInvariants.t.sol` | Launches pinned to genuine pools, presets only, one active market per pool |
| `test/security/NoPrivilegeInvariants.t.sol` | Nobody moves another account's money: every party, from the factory's deployer to a stranger, calls every function with other accounts as targets, and a ledger of every balance checks each change against who may make it |
| `test/security/LauncherAttacks.t.sol` | Against the official Uniswap v3 contracts: a launched pool waits the full watch period, never reaches Standard, gains nothing from liquidity added just before launch, is as deep downwards as upwards, and cannot come from another DEX; the mint callback pays nobody outside a launch and no standing approval is spendable by others; a pool squatted in advance cannot block a launch; the launched liquidity is locked; the launcher's whole surface |
| `test/security/Attacks.t.sol` | One test per weak spot: thin-pool price pushes, zero circuit breaker, foreign price sources, self-trades and the underwater bounty (capped at the fee that was due, so dust positions cannot farm insurance), token crashes and broken token contracts, keeper outages, one-sided vault bleed, liquidity flash-adds and pulls, pools with liquidity on one side of the price only, pool squatting, liquidity sandwiches, funding after idle periods, rounding dust, a token re-entering the factory, and the external surface of every contract (no owner, admin, pause or setter) |
| `test/symbolic/` | Halmos proofs over every input: closing at the entry price realizes nothing; narrowing the skew never pays a skew fee; trading and liquidation fees split into parts that sum exactly, with insurance within its room and the caller's bounty within half the fee and its cap; a pool move that leaves the tick range or has no liquidity costs nothing; the pool depth reading is unaffected by its cumulative wrapping |

Run the symbolic proofs with Halmos:

```
cd contracts
pip install halmos==0.3.3
halmos --match-contract Symbolic --function check_ --solver-timeout-assertion 60000
```

## Repository checks

Every commit is checked before it is made and again before it is pushed. The repository guard runs on every push to every branch and on every pull request; the contract checks run on every pull request and every push to `dev` and `main`:

- `tools/rule-scan.sh` checks author identity, UTC commit dates, signatures, file names and added lines.
- `.githooks/` runs those checks locally. Enable them with `git config core.hooksPath .githooks`.
- `.github/workflows/guard.yml` runs them in CI, together with a secret scan.
- `.github/workflows/contracts.yml` runs formatting, build and tests, the invariant suites in a parallel job, the symbolic proofs, a coverage report and Slither.
- `.github/workflows/nightly.yml` runs every invariant suite at 1,000 runs of 1,000 calls and every unit fuzz test at 100,000 runs, on `dev`, each night.

## Branches

- `main`: released code.
- `dev`: finished, tested work waiting for release.

Changes reach `dev` only through pull requests and are merged by fast-forward, so every commit keeps its author and signature. `main` only takes commits that are already on `dev`.

## Security

Report vulnerabilities privately, never in a public issue: see [SECURITY.md](SECURITY.md).

## License

Business Source License 1.1: see [LICENSE](LICENSE). Each version becomes GPL-2.0-or-later on 2030-12-06, or four years after it is first published if that comes sooner. Third-party code keeps its own license, marked in its file header.
