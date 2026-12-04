// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice The reads the mainnet deploy makes on USDC on Elysium, a token minted by Elysium's
///         ERC-20 gateway against USDC held on HyperEVM.
interface IBridgedToken {
    function decimals() external view returns (uint8);

    /// The gateway on Elysium that mints and burns the token.
    function l2Gateway() external view returns (address);

    /// The token on HyperEVM it represents.
    function l1Address() external view returns (address);
}
