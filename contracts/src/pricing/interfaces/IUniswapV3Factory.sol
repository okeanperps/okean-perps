// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IUniswapV3Factory
/// @notice The part of the Elysium Uniswap v3 factory that the market factory reads, to check
///         that a pool is one the DEX itself deployed.
interface IUniswapV3Factory {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}
