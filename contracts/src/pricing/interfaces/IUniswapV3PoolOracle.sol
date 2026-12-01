// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IUniswapV3PoolOracle
/// @notice The part of an Elysium Uniswap v3 pool that the pool price adapter reads.
/// @dev Deliberately leaves out slot0 and every other spot value: the adapter can only see
///      time-weighted cumulative ticks.
interface IUniswapV3PoolOracle {
    function token0() external view returns (address);

    function token1() external view returns (address);

    /// @notice Cumulative tick values as of each `secondsAgos` entry before now.
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (
            int56[] memory tickCumulatives,
            uint160[] memory secondsPerLiquidityCumulativeX128s
        );
}
