// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolDepth} from "../pricing/PoolDepth.sol";
import {TickMath} from "../pricing/TickMath.sol";

/// @title RuneSeed
/// @notice The pool seed of a rune, from its terms alone: the pool opens at the mint price, and
///         one position spans RANGE_TICKS each side of it, as the test-token launcher's does,
///         with as much liquidity as the USDC budget pays for at that price.
library RuneSeed {
    /// @notice Tick spacing of the 0.3% fee tier.
    int24 internal constant TICK_SPACING = 60;

    /// @notice The position reaches at least this many ticks (about 3.7%) past the open price
    ///         on each side, as the test-token launcher's does. The market factory reads depth
    ///         198 ticks (2%) each side of the time-weighted price, so the price can drift 162
    ///         ticks (about 1.6%) before a position edge enters that band.
    int24 internal constant RANGE_TICKS = 360;

    /// @notice Most liquidity a 0.3% pool takes on one tick: type(uint128).max over its 29,575
    ///         usable ticks, as the pool itself computes it.
    uint128 internal constant MAX_LIQUIDITY = type(uint128).max / 29_575;

    uint256 internal constant Q96 = 1 << 96;

    error PriceOutOfRange();

    struct Plan {
        /// The open price, as the pool stores it.
        uint160 sqrtPriceX96;
        /// The pool's tick at that price.
        int24 tick;
        int24 tickLower;
        int24 tickUpper;
        /// The position's liquidity, for the whole USDC budget at the open price.
        uint128 liquidity;
        /// What moving the price 2% costs with that liquidity, as the market factory reads it
        /// while the price stays at the open tick.
        uint256 moveCost;
    }

    /// @notice The seed for `usdcBudget` USDC at `mintPrice` USDC per `amountPerMint` tokens.
    ///         Reverts with PriceOutOfRange if that price, with its range, does not fit the
    ///         pool's ticks.
    /// @param usdcIsToken1 True when USDC sorts after the rune token in the pool.
    function plan(uint256 mintPrice, uint256 amountPerMint, uint256 usdcBudget, bool usdcIsToken1)
        internal
        pure
        returns (Plan memory p)
    {
        p.sqrtPriceX96 = sqrtPrice(mintPrice, amountPerMint, usdcIsToken1);
        p.tick = tickAt(p.sqrtPriceX96);
        int24 base = _floorToSpacing(p.tick);
        p.tickLower = base - RANGE_TICKS;
        p.tickUpper = base + TICK_SPACING + RANGE_TICKS;
        if (p.tickLower < TickMath.MIN_TICK || p.tickUpper > TickMath.MAX_TICK) {
            revert PriceOutOfRange();
        }
        p.liquidity = liquidityFor(usdcBudget, p, usdcIsToken1);
        p.moveCost = PoolDepth.moveCost(p.tick, p.liquidity, usdcIsToken1);
    }

    /// @notice The pool's square-root price for `mintPrice` USDC per `amountPerMint` tokens, in
    ///         raw units of token1 per token0, rounded down: exact while the price is below
    ///         2^64, and otherwise to within 2^32 of a square root of at least 2^128, one part
    ///         in 2^96. Both amounts are at most 2^128 - 1, as Terms holds them.
    function sqrtPrice(uint256 mintPrice, uint256 amountPerMint, bool usdcIsToken1)
        internal
        pure
        returns (uint160)
    {
        (uint256 num, uint256 den) =
            usdcIsToken1 ? (mintPrice, amountPerMint) : (amountPerMint, mintPrice);
        if (num == 0 || den == 0 || num > type(uint128).max) revert PriceOutOfRange();
        // num * 2^192 / den fits in 256 bits only below 2^64; above, num * 2^128 / den still
        // does, as num < 2^128.
        uint256 s = num / den < 1 << 64
            ? Math.sqrt(Math.mulDiv(num, 1 << 192, den))
            : Math.sqrt(Math.mulDiv(num, 1 << 128, den)) << 32;
        if (
            s < TickMath.getSqrtPriceAtTick(TickMath.MIN_TICK)
                || s >= TickMath.getSqrtPriceAtTick(TickMath.MAX_TICK)
        ) revert PriceOutOfRange();
        // Below the largest sqrt price, which fits in 160 bits.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(s);
    }

    /// @notice The greatest tick whose square-root price is at most `sqrtPriceX96`, as the pool
    ///         sets its tick. `sqrtPriceX96` must be within the pool's price range.
    function tickAt(uint160 sqrtPriceX96) internal pure returns (int24) {
        int24 lo = TickMath.MIN_TICK;
        int24 hi = TickMath.MAX_TICK;
        while (lo < hi) {
            // Rounds up, so the search always moves.
            int24 mid = lo + (hi - lo + 1) / 2;
            if (TickMath.getSqrtPriceAtTick(mid) <= sqrtPriceX96) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    }

    /// @notice The most liquidity whose USDC side, at the plan's open price, the pool rounds
    ///         to at most `usdcBudget`, capped at what one tick can take. One unit of USDC is
    ///         held back for the pool's rounding, as the test-token launcher does.
    function liquidityFor(uint256 usdcBudget, Plan memory p, bool usdcIsToken1)
        internal
        pure
        returns (uint128)
    {
        if (usdcBudget <= 1) return 0;
        uint256 l;
        if (usdcIsToken1) {
            // amount1 = L * (sqrt(P) - sqrt(P lower)) / Q96
            uint256 lower = TickMath.getSqrtPriceAtTick(p.tickLower);
            l = Math.mulDiv(usdcBudget - 1, Q96, p.sqrtPriceX96 - lower);
        } else {
            // amount0 = L * Q96 * (sqrt(P upper) - sqrt(P)) / (sqrt(P upper) * sqrt(P))
            uint256 upper = TickMath.getSqrtPriceAtTick(p.tickUpper);
            l = Math.mulDiv(
                Math.mulDiv(usdcBudget - 1, p.sqrtPriceX96, Q96), upper, upper - p.sqrtPriceX96
            );
        }
        // At most MAX_LIQUIDITY, which fits in 128 bits.
        // forge-lint: disable-next-line(unsafe-typecast)
        return l > MAX_LIQUIDITY ? MAX_LIQUIDITY : uint128(l);
    }

    function _floorToSpacing(int24 tick) private pure returns (int24) {
        int24 q = tick / TICK_SPACING;
        if (tick < 0 && tick % TICK_SPACING != 0) --q;
        // Rounding down to the spacing grid is the point of dividing first.
        // forge-lint: disable-start(divide-before-multiply)
        // slither-disable-next-line divide-before-multiply
        return q * TICK_SPACING;
        // forge-lint: disable-end(divide-before-multiply)
    }
}
