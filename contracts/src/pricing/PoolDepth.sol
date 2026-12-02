// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "./TickMath.sol";
import {IUniswapV3PoolOracle} from "./interfaces/IUniswapV3PoolOracle.sol";

/// @title PoolDepth
/// @notice How much USDC it takes to move a pool's price 2%, from time-weighted readings only:
///         the mean tick and the harmonic-mean in-range liquidity over a window, both from the
///         pool's own oracle. Spot price and spot liquidity are never read.
library PoolDepth {
    /// @notice 198 ticks: 1.0001^198 = 1.019996, a price move just under 2%.
    int24 internal constant MOVE_TICKS = 198;

    uint256 internal constant Q96 = 1 << 96;

    /// @notice USDC (raw units) to add to the pool to raise the token's price 2%, with
    ///         `liquidity` in range at `tick`, using the pool's own amount formulas. Rounded
    ///         down. Assumes the liquidity holds across the whole move. Zero when the move
    ///         would leave the tick range.
    /// @param usdcIsToken1 True when USDC is the pool's token1 (the token's price rises with
    ///        the tick); false when it is token0 (the token's price rises as the tick falls).
    function moveCost(int24 tick, uint128 liquidity, bool usdcIsToken1)
        internal
        pure
        returns (uint256)
    {
        if (liquidity == 0) return 0;
        if (usdcIsToken1) {
            if (tick < TickMath.MIN_TICK || tick > TickMath.MAX_TICK - MOVE_TICKS) return 0;
            uint256 lo = TickMath.getSqrtPriceAtTick(tick);
            uint256 hi = TickMath.getSqrtPriceAtTick(tick + MOVE_TICKS);
            // amount1 = L * (sqrt(hi) - sqrt(lo))
            return Math.mulDiv(liquidity, hi - lo, Q96);
        }
        if (tick < TickMath.MIN_TICK + MOVE_TICKS || tick > TickMath.MAX_TICK) return 0;
        uint256 upper = TickMath.getSqrtPriceAtTick(tick);
        uint256 lower = TickMath.getSqrtPriceAtTick(tick - MOVE_TICKS);
        // amount0 = L * (sqrt(upper) - sqrt(lower)) / (sqrt(upper) * sqrt(lower))
        return Math.mulDiv(uint256(liquidity) << 96, upper - lower, upper) / lower;
    }

    /// @notice Harmonic-mean in-range liquidity over `secondsElapsed`, from two readings of
    ///         the pool's cumulative seconds per liquidity (which may wrap). Zero when nothing
    ///         elapsed or the cumulative did not move.
    function harmonicLiquidity(uint256 secondsElapsed, uint160 start, uint160 end)
        internal
        pure
        returns (uint128)
    {
        uint160 delta;
        unchecked {
            delta = end - start;
        }
        if (secondsElapsed == 0 || delta == 0) return 0;
        uint256 l = Math.mulDiv(secondsElapsed, 1 << 128, delta);
        return l > type(uint128).max ? type(uint128).max : uint128(l);
    }

    /// @notice Mean tick (rounded towards negative infinity, as the pool's own oracle does) and
    ///         harmonic-mean liquidity over the last `window` seconds. ok = false when the pool
    ///         cannot answer for that window. Never reverts.
    function read(IUniswapV3PoolOracle pool, uint32 window)
        internal
        view
        returns (bool ok, int24 meanTick, uint128 liquidity)
    {
        if (window == 0) return (false, 0, 0);
        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = window;
        try pool.observe(secondsAgos) returns (
            int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidity
        ) {
            if (tickCumulatives.length != 2 || secondsPerLiquidity.length != 2) {
                return (false, 0, 0);
            }
            int56 delta;
            // Cumulatives may wrap, as in the pool itself; garbage lands outside the tick range.
            unchecked {
                delta = tickCumulatives[1] - tickCumulatives[0];
            }
            int56 span = int56(uint56(window));
            int56 avg = delta / span;
            if (delta < 0 && delta % span != 0) --avg;
            if (avg < TickMath.MIN_TICK || avg > TickMath.MAX_TICK) return (false, 0, 0);
            // forge-lint: disable-next-line(unsafe-typecast)
            meanTick = int24(avg); // checked against the tick range above
            liquidity = harmonicLiquidity(window, secondsPerLiquidity[0], secondsPerLiquidity[1]);
            return (true, meanTick, liquidity);
        } catch {
            return (false, 0, 0);
        }
    }
}
