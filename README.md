# Okean Perps

Permissionless perpetual markets for tokens on Elysium.

Anyone can open a market for an Elysium token with a qualifying DEX pool, choosing from fixed risk tiers. Traders post USDC margin, prices are time-averaged and capped, and every market has its own vault and insurance fund.

## Repository checks

Every commit is checked before it is made and again before it is pushed, and the same checks run on every push and pull request:

- `tools/rule-scan.sh` checks author identity, UTC commit dates, signatures, file names and added lines.
- `.githooks/` runs those checks locally. Enable them with `git config core.hooksPath .githooks`.
- `.github/workflows/guard.yml` runs them in CI, together with a secret scan.

## Branches

- `main`: released code.
- `dev`: finished, tested work waiting for release.

Changes reach `dev` only through pull requests and are merged by fast-forward, so every commit keeps its author and signature. `main` only takes commits that are already on `dev`.
