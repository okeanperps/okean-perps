# Okean Perps

Permissionless perpetual markets for tokens on Elysium.

Anyone can open a market for an Elysium token with a qualifying DEX pool, choosing from fixed risk tiers. Traders post USDC margin, prices are time-averaged and capped, and every market has its own vault and insurance fund.

## Contracts

Solidity, built and tested with Foundry, in `contracts/`.

```
cd contracts
forge build
forge test
```

| Contract | Purpose |
| --- | --- |
| `src/test-tokens/TestUSDC.sol` | USDC stand-in for Elysium testnet: 6 decimals, 10,000 tUSDC per claim, one claim per address per day |
| `src/config/ElysiumChains.sol` | Elysium chain IDs (testnet 99801, mainnet 99901) |
| `src/pricing/PoolTwapAdapter.sol` | Prices a token from its pinned USDC pool on an Elysium DEX: 30-minute average mark, trades within 2% of the 5-minute average, never spot. Also reports the open interest the pool's depth supports now, from the last 30 minutes' average tick and liquidity, never above the lowest depth any call recorded over the last 30 to 35 minutes. Every update() call records the cost at the thinner side within 2% of the price, up or down, so liquidity pulled from one side stops opens at the next call, and liquidity added for one transaction cannot raise the cap |
| `src/pricing/PoolDepth.sol` | USDC it takes to move a pool's price 2%, from the pool's own time-weighted tick and liquidity readings |
| `src/pricing/PoolBand.sol` | The thinnest liquidity within 2% of a pool's time-weighted tick, up or down, from the pool's tick table. Valued at the mean price, a 2% push down costs what a 2% push up costs for the same liquidity, so the lower of the two is the cost at the thinner side. It only ever lowers the time-weighted reading. At the factory's minimum tick spacing of 10 the band holds at most 40 boundaries, within the 64 it reads, so dust positions cannot make it unreadable. A linked library, so the walk exists once on chain |
| `src/pricing/HyperCoreAdapter.sol` | Prices an asset from HyperCore: readings at most 2 seconds old, oracle and mark within 1% |
| `src/pricing/CappedPriceAdapter.sol` | Rules every adapter shares: pinned source, per-update move cap (0.5% to 10%, never off), one update per interval, close-only and paused states as prices age |
| `src/pricing/PricingConstants.sol` | Fixed pricing limits |
| `src/pricing/TickPrice.sol` | Pool tick to USDC price, 18 decimals |
| `src/market/PerpMarket.sol` | One perpetual market: USDC margin, one net position per account, fills at the worse of mark and entry reference, lazy funding, skew fee, leverage stepping down as skew nears its cap, no self-trades. A close realizes profit only while the price is live and the reference readable, so nobody profits from a stale mark. Prices count at most 1e12 USDC per token and each side holds at most 1e22 tokens, so no amount can overflow and exit never bricks. Opens and size increases stop while open interest is above the lower of the cap set at launch and the live cap from the pool's depth; reducing and closing never do. Anyone can liquidate an account below maintenance at the mark: the position is cut back to the tier's target before it is closed in full, fills at the price the trader's own close would get, and pays a 1% fee, half to the caller (up to 100 USDC) and half to insurance; an account that cannot pay the fee earns its caller 5 USDC from insurance when insurance holds it. Liquidations stop while the price is paused. Read-only views report each side's leverage limit at the current skew, the hourly funding rate, and the liquidation price of an account or of a position before it is opened |
| `src/market/MarketVault.sol` | Each market's capital, held in the market itself: creator first-loss stake (locked while positions are open), liquidity shares priced at a value that ignores unrealized trader losses on exit, withdrawals after a 24 h cooldown and capped by the capital backing open skew, an insurance fund, and the fee split (50% vault, 20% insurance until it holds 5% of open interest, 20% treasury, 10% creator). Losses fall on margin, then insurance, then the creator stake, then liquidity, then a haircut on winners shown on-chain |
| `src/market/MarketTiers.sol` | Preset risk tiers (Guarded, Standard); markets take a tier, never raw risk numbers |
| `src/factory/MarketFactory.sol` | Lets anyone launch a market on a preset tier for a token with a Uniswap v3 USDC pool on Elysium. The pool is registered first and watched for the tier's age (24 hours Guarded, 7 days Standard); then it must be a pool the DEX deployed, with a tick spacing of at least 10, 30 minutes of price history and enough depth (10,000 or 50,000 USDC to move its price 2%, up or down, whichever costs less, so a pool with liquidity on only one side of its price cannot launch). The factory deploys the price adapter with the pool pinned and the market, with an open-interest cap of 25% (Guarded) or 50% (Standard) of that cost. The creator stakes the tier's minimum in the same transaction. One market per pool; it can be replaced only once inactive (stake below its tier's minimum, no open interest), and the old market stays listed. No owner, no admin. `tierParams` reports each tier's presets for apps to read |
| `src/factory/MarketDeployer.sol` | Holds the market's creation code for its factory, which deploys markets and seeds their creator stake through it |
| `src/market/MarketMath.sol` | Market maths; every amount rounds against the trader |
| `src/mocks/MockHyperCorePrices.sol` | HyperCore price stand-in until the precompile is live; deploys only on Elysium testnet or a local test chain |
| `script/DeployTestUSDC.s.sol` | Deploys TestUSDC; refuses any chain except Elysium testnet |

Deploy to Elysium testnet:

```
cp .env.example .env
forge script script/DeployTestUSDC.s.sol --rpc-url elysium_testnet --broadcast --account <your-keystore>
```

## Security

Every security rule has a Foundry invariant test, and parts of the maths are proven symbolically:

| Test | What it checks |
| --- | --- |
| `test/market/PerpMarketInvariants.t.sol` | No value created, vault loss bounded, winners never overpaid, funding zero-sum, no self-trades, exit always open, markets sealed from each other |
| `test/pricing/PriceAdapterInvariants.t.sol` | Price source pinned, circuit breaker never below its minimum |
| `test/factory/MarketFactoryInvariants.t.sol` | Launches pinned to genuine pools, presets only, one active market per pool |
| `test/security/NoPrivilegeInvariants.t.sol` | Nobody moves another account's money: every party, from the factory's deployer to a stranger, calls every function with other accounts as targets, and a ledger of every balance checks each change against who may make it |
| `test/security/Attacks.t.sol` | One test per weak spot: thin-pool price pushes, zero circuit breaker, foreign price sources, self-trades and the underwater bounty, token crashes and broken token contracts, keeper outages, one-sided vault bleed, liquidity flash-adds and pulls, pools with liquidity on one side of the price only, pool squatting, liquidity sandwiches, funding after idle periods, rounding dust, a token re-entering the factory, and the external surface of every contract (no owner, admin, pause or setter) |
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
