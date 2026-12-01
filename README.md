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
| `script/DeployTestUSDC.s.sol` | Deploys TestUSDC; refuses any chain except Elysium testnet |

Deploy to Elysium testnet:

```
cp .env.example .env
forge script script/DeployTestUSDC.s.sol --rpc-url elysium_testnet --broadcast --account <your-keystore>
```

## Repository checks

Every commit is checked before it is made and again before it is pushed, and the same checks run on every push and pull request:

- `tools/rule-scan.sh` checks author identity, UTC commit dates, signatures, file names and added lines.
- `.githooks/` runs those checks locally. Enable them with `git config core.hooksPath .githooks`.
- `.github/workflows/guard.yml` runs them in CI, together with a secret scan.
- `.github/workflows/contracts.yml` runs formatting, build, tests and Slither.

## Branches

- `main`: released code.
- `dev`: finished, tested work waiting for release.

Changes reach `dev` only through pull requests and are merged by fast-forward, so every commit keeps its author and signature. `main` only takes commits that are already on `dev`.
