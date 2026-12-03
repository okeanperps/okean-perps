// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {PoolDepth} from "./PoolDepth.sol";
import {TickMath} from "./TickMath.sol";
import {IUniswapV3PoolTicks} from "./interfaces/IUniswapV3PoolTicks.sol";

/// @title PoolBand
/// @notice How a pool's liquidity is spread within 2% of a time-weighted tick, up and down, from
///         the pool's tick table: which ticks hold position boundaries and how much liquidity
///         each adds or removes when the price crosses it. Spot price and spot liquidity are
///         never read.
///
///         Valued at the mean price, pushing the price down 2% (selling the token) costs exactly
///         what pushing it up 2% costs for the same liquidity. So the lower of the two costs is
///         PoolDepth.moveCost at the thinner side's liquidity, which is what this reports.
/// @dev The tick table is current state, so its reading only ever lowers the time-weighted
///      one: liquidity added for the length of one transaction can at most restore the
///      time-weighted figure, never exceed it. An external library, so the walk exists once on
///      chain instead of inside the factory and every price adapter.
library PoolBand {
    /// @notice Most position boundaries read within 2% of the tick, both sides together. A band
    ///         holding more reads as unreadable, which counts as no depth.
    uint256 internal constant MAX_BAND_TICKS = 64;

    /// @notice Narrowest tick spacing a launch pool may have. The band spans 2 * MOVE_TICKS
    ///         (396) ticks, so at this spacing it holds at most 396 / 10 + 1 = 40 boundaries,
    ///         within MAX_BAND_TICKS: no number of dust positions can make it unreadable.
    int24 internal constant MIN_TICK_SPACING = 10;

    uint256 private constant UNREADABLE = type(uint256).max;

    /// @notice The thinnest in-range liquidity within 2% of `tick`, up or down, given
    ///         `liquidity` in range at `tick`: walks the pool's position boundaries in the band
    ///         and applies the liquidity each adds or removes when the price crosses it. Never
    ///         above `liquidity`; zero when the band leaves the tick range or a side runs dry.
    ///         ok = false when the tick table cannot be read or the band holds more than
    ///         MAX_BAND_TICKS boundaries. Never reverts.
    function bandLiquidity(IUniswapV3PoolTicks pool, int24 tick, uint128 liquidity)
        external
        view
        returns (bool ok, uint128)
    {
        if (liquidity == 0) return (true, 0);
        int24 lo = tick - PoolDepth.MOVE_TICKS;
        int24 hi = tick + PoolDepth.MOVE_TICKS;
        if (lo < TickMath.MIN_TICK || hi > TickMath.MAX_TICK) return (true, 0);
        int24 spacing = 0;
        try pool.tickSpacing() returns (int24 s) {
            spacing = s;
        } catch {
            return (false, 0);
        }
        if (spacing <= 0) return (false, 0);

        int24[] memory at = new int24[](MAX_BAND_TICKS);
        int128[] memory net = new int128[](MAX_BAND_TICKS);
        uint256 n =
            _boundaries(pool, spacing, _floorDiv(lo, spacing) + 1, _floorDiv(hi, spacing), at, net);
        if (n == UNREADABLE) return (false, 0);

        // Up: crossing each boundary above the tick adds its net liquidity. Down: crossing each
        // boundary at or below the tick, from the tick downwards, takes its net liquidity away.
        int256 anchor = int256(uint256(liquidity));
        int256 low = anchor;
        int256 run = anchor;
        for (uint256 i; i < n; ++i) {
            if (at[i] > tick) {
                run += net[i];
                if (run < low) low = run;
            }
        }
        run = anchor;
        for (uint256 i = n; i > 0; --i) {
            if (at[i - 1] <= tick) {
                run -= net[i - 1];
                if (run < low) low = run;
            }
        }
        // `low` never exceeds `anchor`, which fits in uint128.
        // forge-lint: disable-next-line(unsafe-typecast)
        return (true, low <= 0 ? 0 : uint128(uint256(low)));
    }

    /// @dev Fills `at` and `net` with the position boundaries on spaced ticks `c` to `last`,
    ///      ascending, and returns how many; UNREADABLE when the table cannot be read or holds
    ///      more than MAX_BAND_TICKS of them.
    function _boundaries(
        IUniswapV3PoolTicks pool,
        int24 spacing,
        int24 c,
        int24 last,
        int24[] memory at,
        int128[] memory net
    ) private view returns (uint256 n) {
        uint256 bits = 0;
        int24 loaded = type(int24).max;
        bool ok;
        for (; c <= last; ++c) {
            if (c >> 8 != loaded) {
                loaded = c >> 8;
                (ok, bits) = _bitmapWord(pool, loaded);
                if (!ok) return UNREADABLE;
            }
            if (bits == 0) {
                // Nothing in this word: go to its last tick, so the loop moves to the next.
                c = ((loaded + 1) << 8) - 1;
                continue;
            }
            // The low eight bits of the spaced tick: its bit in the word, as the pool sets it.
            // forge-lint: disable-next-line(unsafe-typecast)
            if (bits & (uint256(1) << (uint24(c) & 0xff)) == 0) continue;
            if (n == MAX_BAND_TICKS) return UNREADABLE;
            at[n] = c * spacing;
            (ok, net[n]) = _netAt(pool, at[n]);
            if (!ok) return UNREADABLE;
            ++n;
        }
    }

    /// @dev One word of the pool's tick bitmap; ok = false if unreadable.
    function _bitmapWord(IUniswapV3PoolTicks pool, int24 word)
        private
        view
        returns (bool ok, uint256 bits)
    {
        // Word positions of ticks in the tick range fit in int16.
        // At most four words per band, each read guarded; a failed read counts as no depth.
        // forge-lint: disable-next-line(unsafe-typecast)
        // slither-disable-next-line calls-loop
        try pool.tickBitmap(int16(word)) returns (uint256 b) {
            return (true, b);
        } catch {
            return (false, 0);
        }
    }

    /// @dev Net liquidity of the boundary at `tick`; ok = false if unreadable.
    function _netAt(IUniswapV3PoolTicks pool, int24 tick)
        private
        view
        returns (bool ok, int128 liquidityNet)
    {
        // At most MAX_BAND_TICKS reads, each guarded; only the boundary's net liquidity is used.
        // slither-disable-next-line calls-loop,unused-return
        try pool.ticks(tick) returns (
            uint128, int128 net, uint256, uint256, int56, uint160, uint32, bool
        ) {
            return (true, net);
        } catch {
            return (false, 0);
        }
    }

    /// @dev `a / b` rounded towards negative infinity, for `b > 0`.
    function _floorDiv(int24 a, int24 b) private pure returns (int24 q) {
        q = a / b;
        if (a < 0 && a % b != 0) --q;
    }
}
