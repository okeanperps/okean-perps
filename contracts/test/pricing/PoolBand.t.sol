// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {PoolBand} from "../../src/pricing/PoolBand.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {TickMath} from "../../src/pricing/TickMath.sol";
import {IUniswapV3PoolTicks} from "../../src/pricing/interfaces/IUniswapV3PoolTicks.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockTwapPool} from "../mocks/MockTwapPool.sol";

contract PoolBandTest is Test {
    int24 internal constant TICK = -276_324; // about 1 USDC per 18-decimal token
    int24 internal constant BELOW = -276_360; // the spaced tick at or below TICK (spacing 60)
    int24 internal constant ABOVE = -276_300; // the spaced tick above TICK
    uint128 internal constant L = 2e19;

    MockLaunchPool internal pool;

    function setUp() public {
        pool = new MockLaunchPool(address(1), address(2), address(3), 3000, TICK, L);
    }

    function _band(int24 tick, uint128 liquidity) internal view returns (bool, uint128) {
        return PoolBand.bandLiquidity(IUniswapV3PoolTicks(address(pool)), tick, liquidity);
    }

    function test_NoBoundariesKeepsTheLiquidity() public view {
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, L);
    }

    function test_ZeroLiquidityIsZero() public view {
        (bool ok, uint128 band) = _band(TICK, 0);
        assertTrue(ok);
        assertEq(band, 0);
    }

    /// All liquidity starts at the price and runs upwards: nothing to sell into below it.
    function test_OneSidedAboveIsZero() public {
        pool.setTickNet(BELOW, int128(L));
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, 0);
    }

    /// All liquidity ends just above the price: nothing to buy from above it.
    function test_OneSidedBelowIsZero() public {
        pool.setTickNet(ABOVE, -int128(L));
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, 0);
    }

    /// A wide position and a second one only above the price: the band reads the wide one.
    function test_ThinnerSideWins() public {
        uint128 wide = L / 4;
        pool.setTickNet(BELOW - 60, int128(L - wide));
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, wide);
    }

    /// Boundaries beyond 2% either side do not count; one exactly 198 ticks above does.
    function test_OnlyTheTwoPercentBandCounts() public {
        pool.setTickSpacing(1);
        pool.setTickNet(TICK - 198, int128(L)); // the band's lower edge: excluded
        pool.setTickNet(TICK + 199, -int128(L)); // past the upper edge: excluded
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, L);

        pool.setTickNet(TICK + 198, -int128(L / 2)); // the upper edge itself: included
        (ok, band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, L / 2);
    }

    function test_NeverAboveTheLiquidity() public {
        // Boundaries that would only add liquidity in both directions.
        pool.setTickNet(ABOVE, int128(L));
        pool.setTickNet(BELOW, -int128(L));
        (bool ok, uint128 band) = _band(TICK, L);
        assertTrue(ok);
        assertEq(band, L);
    }

    function test_TooManyBoundariesIsUnreadable() public {
        pool.setTickSpacing(1);
        for (int24 i = 1; i <= 65; ++i) {
            pool.setTickNet(TICK - 100 + i, 1);
        }
        (bool ok,) = _band(TICK, L);
        assertFalse(ok);
    }

    function test_UnreadableTickTable() public {
        pool.setTickNet(BELOW, 1);
        pool.setTicksFail(true);
        (bool ok,) = _band(TICK, L);
        assertFalse(ok);

        // A pool with no tick table at all.
        MockTwapPool bare = new MockTwapPool(address(1), address(2), TICK);
        (ok,) = PoolBand.bandLiquidity(IUniswapV3PoolTicks(address(bare)), TICK, L);
        assertFalse(ok);

        pool.setTicksFail(false);
        pool.setTickSpacing(0);
        (ok,) = _band(TICK, L);
        assertFalse(ok);
    }

    function test_BandLeavingTheTickRangeIsZero() public view {
        (bool ok, uint128 band) = _band(TickMath.MIN_TICK + 197, L);
        assertTrue(ok);
        assertEq(band, 0);
        (ok, band) = _band(TickMath.MAX_TICK - 197, L);
        assertTrue(ok);
        assertEq(band, 0);
    }

    /// Against a brute-force reading of the liquidity at every tick in the band, for random
    /// boundaries on random spacings, ticks of both signs and bitmap words on both sides.
    function testFuzz_MatchesEveryTickReading(
        uint256 spacingSeed,
        int24 tick,
        uint128 liquidity,
        int16[8] memory offsets,
        int96[8] memory nets
    ) public {
        int24[4] memory spacings = [int24(1), 10, 60, 200];
        int24 spacing = spacings[spacingSeed % 4];
        pool.setTickSpacing(spacing);
        tick = int24(bound(tick, TickMath.MIN_TICK + 500, TickMath.MAX_TICK - 500));
        liquidity = uint128(bound(liquidity, 1, type(uint96).max));
        for (uint256 i; i < 8; ++i) {
            int24 at = tick + int24(bound(offsets[i], -260, 260));
            at -= at % spacing; // onto the spacing (towards zero)
            pool.setTickNet(at, nets[i]);
        }

        (bool ok, uint128 band) = _band(tick, liquidity);
        assertTrue(ok);
        assertEq(band, _reference(tick, liquidity));
        assertLe(band, liquidity);
    }

    /// Liquidity at every tick in the band, stepping one tick at a time from `tick` and reading
    /// each tick's boundary directly (no bitmap), and its minimum.
    function _reference(int24 tick, uint128 liquidity) internal view returns (uint128) {
        int24 lo = tick - PoolDepth.MOVE_TICKS;
        int256[] memory net = new int256[](uint24(2 * PoolDepth.MOVE_TICKS + 1));
        for (int24 x = lo; x <= tick + PoolDepth.MOVE_TICKS; ++x) {
            net[uint24(x - lo)] = _netOf(x);
        }
        int256 low = int256(uint256(liquidity));
        int256 l = low;
        // Up: the liquidity at x > tick includes every boundary crossed in (tick, x].
        for (int24 x = tick + 1; x <= tick + PoolDepth.MOVE_TICKS; ++x) {
            l += net[uint24(x - lo)];
            if (l < low) low = l;
        }
        // Down: the liquidity at x - 1 < tick excludes every boundary in (x - 1, tick].
        l = int256(uint256(liquidity));
        for (int24 x = tick; x > lo; --x) {
            l -= net[uint24(x - lo)];
            if (l < low) low = l;
        }
        return low <= 0 ? 0 : uint128(uint256(low));
    }

    function _netOf(int24 at) internal view returns (int256) {
        if (at % pool.tickSpacing() != 0) return 0;
        (, int128 net,,,,,,) = pool.ticks(at);
        return net;
    }
}
