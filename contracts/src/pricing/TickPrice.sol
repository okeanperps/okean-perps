// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "./TickMath.sol";

/// @title TickPrice
/// @notice Converts a pool tick (price = 1.0001^tick, token1 per token0 in raw units) into a
///         USDC price per whole token with 18 decimals.
library TickPrice {
    int24 internal constant MIN_TICK = TickMath.MIN_TICK;
    int24 internal constant MAX_TICK = TickMath.MAX_TICK;

    error TickOutOfRange(int24 tick);

    /// @notice sqrt(1.0001^tick) as a Q64.96 number, rounded up.
    function sqrtRatioAtTick(int24 tick) internal pure returns (uint160) {
        if (tick < MIN_TICK || tick > MAX_TICK) revert TickOutOfRange(tick);
        return TickMath.getSqrtPriceAtTick(tick);
    }

    /// @notice USDC per one whole base token, 18 decimals, at `tick`.
    /// @param baseIsToken0 True when the priced token is the pool's token0 (USDC is token1).
    /// @param baseDecimals Decimals of the priced token, at most 18.
    /// @param quoteDecimals Decimals of USDC, at most 18.
    function quotePrice(int24 tick, bool baseIsToken0, uint8 baseDecimals, uint8 quoteDecimals)
        internal
        pure
        returns (uint256)
    {
        uint256 sqrtRatio = sqrtRatioAtTick(tick);
        // One whole base token, scaled up by the 18 price decimals.
        uint256 scale = 10 ** (uint256(baseDecimals) + 18);
        uint256 scaled;
        if (sqrtRatio <= type(uint128).max) {
            uint256 ratioX192 = sqrtRatio * sqrtRatio;
            scaled = baseIsToken0
                ? Math.mulDiv(ratioX192, scale, 1 << 192)
                : Math.mulDiv(1 << 192, scale, ratioX192);
        } else {
            uint256 ratioX128 = Math.mulDiv(sqrtRatio, sqrtRatio, 1 << 64);
            scaled = baseIsToken0
                ? Math.mulDiv(ratioX128, scale, 1 << 128)
                : Math.mulDiv(1 << 128, scale, ratioX128);
        }
        return scaled / 10 ** uint256(quoteDecimals);
    }
}
