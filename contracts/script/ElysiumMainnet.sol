// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title ElysiumMainnet
/// @notice The third-party contracts the Elysium mainnet deployment uses, each from its official
///         source. Nothing here is deployed by us.
library ElysiumMainnet {
    /// Uniswap's official v3 factory on Elysium (chain 99901), from Uniswap's v3 deployment
    /// list: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-elysium-deployments
    address internal constant UNISWAP_V3_FACTORY = 0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f;

    /// USDC on Elysium mainnet, the canonical one in Elysium's key contracts list:
    /// https://elysium.kinetiq.xyz/docs/contract-addresses
    /// Look-alike tokens named USDC exist; only this address is used.
    address internal constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;

    /// Elysium's ERC-20 gateway, which mints and burns USDC on Elysium against USDC held on
    /// HyperEVM, from the same list.
    address internal constant ERC20_GATEWAY = 0x5DC84e4Cb0F9082246E92a5585C5395592B1aF1f;

    /// USDC on HyperEVM, which Elysium's USDC represents 1:1, from Circle's USDC address list:
    /// https://developers.circle.com/stablecoins/usdc-contract-addresses
    address internal constant HYPEREVM_USDC = 0xb88339CB7199b77E23DB6E890353E22632Ba630f;
}
