// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IUniswapV3PoolTicks
/// @notice The tick table of an Elysium Uniswap v3 pool: which ticks hold position boundaries
///         and how much liquidity each adds or removes when the price crosses it. Read only to
///         see how liquidity is spread around a time-weighted tick; never as a price.
interface IUniswapV3PoolTicks {
    function tickSpacing() external view returns (int24);

    /// @notice One bit per spaced tick, set when the tick holds a position boundary.
    function tickBitmap(int16 wordPosition) external view returns (uint256);

    function ticks(int24 tick)
        external
        view
        returns (
            uint128 liquidityGross,
            int128 liquidityNet,
            uint256 feeGrowthOutside0X128,
            uint256 feeGrowthOutside1X128,
            int56 tickCumulativeOutside,
            uint160 secondsPerLiquidityOutsideX128,
            uint32 secondsOutside,
            bool initialized
        );
}
