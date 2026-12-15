# Deployments

`99801.json` holds the Elysium testnet addresses. Only `contracts/script/DeployTestnet.s.sol`
writes it; the keeper, indexer and web app read it. Its schema:

```json
{
  "chainId": 99801,
  "deployBlock": 0,
  "contracts": {
    "MarketFactory": "0x...",
    "MarketDeployer": "0x...",
    "TestUSDC": "0x...",
    "TestTokenLauncher": "0x..."
  },
  "external": {
    "UniswapV3Factory": "0x...",
    "UniswapV3SwapRouter": "0x...",
    "WrappedHYPE": "0x..."
  }
}
```

- `deployBlock` is the block read before the first deploy transaction: indexers start there.
- `external` lists the Uniswap v3 factory, SwapRouter and wrapped HYPE the deployment uses.
  On testnet they are our deployments of the official, unmodified contracts, checked against
  their pinned packages by `contracts/script/VerifyUniswapV3.s.sol`.
- No account addresses and no tier numbers: tiers are read from `MarketFactory.tierParams`.
- `contracts.QuantumAccountFactory` appears once the quantum account factory is deployed beside
  the rest by `contracts/script/DeployQuantumAccounts.s.sol`, which adds it to the file. It makes
  quantum accounts whose everyday key may use this deployment's markets. The key is absent until
  then.
- `contracts.RuneLauncher` appears the same way once the rune launcher is deployed by
  `contracts/script/DeployRuneLauncher.s.sol`. It is absent until then.

`46630.json` holds the Robinhood Chain testnet addresses, written by the same script.
Same layout as `99801.json`, with `"chainId": 46630`, `TestUSDG` (tUSDG, six decimals like
USDG) in place of `TestUSDC`, and `WrappedETH` in place of `WrappedHYPE`. Its `deployBlock` is
Robinhood Chain's own block number.

`99901.json` holds the Elysium mainnet addresses, written only by
`contracts/script/DeployMainnet.s.sol`. Same layout, with only the contracts mainnet has:

```json
{
  "chainId": 99901,
  "deployBlock": 0,
  "contracts": {
    "MarketFactory": "0x...",
    "MarketDeployer": "0x..."
  },
  "external": {
    "UniswapV3Factory": "0x..."
  }
}
```

On mainnet `UniswapV3Factory` is Uniswap's official Elysium v3 factory.

`4663.json` holds the Robinhood Chain mainnet addresses, written only by
`contracts/script/DeployRobinhood.s.sol`. It has the same layout as `99901.json`, with
`"chainId": 4663`; `UniswapV3Factory` is Uniswap's official Robinhood Chain v3 factory.
Its `deployBlock` is Robinhood Chain's own block number, as on testnet.
