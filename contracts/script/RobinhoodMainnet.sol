// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title RobinhoodMainnet
/// @notice Robinhood Chain mainnet and the third-party contracts its deployment uses, each from
///         its official source. Nothing here is deployed by us.
library RobinhoodMainnet {
    /// Robinhood Chain mainnet. Gas is paid in ETH.
    uint256 internal constant CHAIN_ID = 4663;

    /// Uniswap's official v3 factory on Robinhood Chain, from Uniswap's v3 deployment list:
    /// https://developers.uniswap.org/docs/protocols/v3/deployments/v3-robinhood-chain-deployments
    /// Deployed from Uniswap v3-core 1.0.0, checked against that package before deploying.
    address internal constant UNISWAP_V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;

    /// USDG (Global Dollar), the dollar stablecoin in Robinhood Chain's token contracts list:
    /// https://docs.robinhood.com/chain/contracts
    /// Look-alike tokens may exist; only this address is used.
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;

    /// Wrapped ETH, from the same list.
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
}
