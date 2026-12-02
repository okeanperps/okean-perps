// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {TickMath} from "../../src/pricing/TickMath.sol";
import {IUniswapV3PoolOracle} from "../../src/pricing/interfaces/IUniswapV3PoolOracle.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";

contract PoolDepthTest is Test {
    uint256 internal constant Q96 = 1 << 96;
    /// About 1 USDC per token for an 18-decimal token against 6-decimal USDC as token1.
    int24 internal constant ONE_USDC_TICK = -276_324;
    /// sqrt(1.0001^198) - 1, to 1e18: half of a 1.99960% price move.
    uint256 internal constant HALF_MOVE = 0.0099487e18;

    function _sqrt(int24 tick) internal pure returns (uint256) {
        return TickMath.getSqrtPriceAtTick(tick);
    }

    // ------------------------------------------------------------- move cost

    function test_MoveTicks() public pure {
        assertEq(PoolDepth.MOVE_TICKS, 198);
    }

    function test_MoveCostUsdcToken1() public pure {
        uint128 l = 2e19;
        uint256 cost = PoolDepth.moveCost(ONE_USDC_TICK, l, true);
        // Token1 added as the price rises 198 ticks.
        uint256 ds = _sqrt(ONE_USDC_TICK + 198) - _sqrt(ONE_USDC_TICK);
        assertEq(cost, Math.mulDiv(l, ds, Q96));
        // About L * sqrt(price) * (sqrt(1.02) - 1): roughly 199,000 USDC here.
        uint256 approx = Math.mulDiv(Math.mulDiv(l, _sqrt(ONE_USDC_TICK), Q96), HALF_MOVE, 1e18);
        assertApproxEqRel(cost, approx, 1e15);
        assertApproxEqRel(cost, 199_000e6, 0.01e18);
    }

    function test_MoveCostUsdcToken0() public pure {
        uint128 l = 2e19;
        // USDC as token0: the token's price is 1/price, so the same depth sits at -tick.
        int24 tick = -ONE_USDC_TICK;
        uint256 cost = PoolDepth.moveCost(tick, l, false);
        // Token0 added as the price (token1 per token0) falls 198 ticks.
        uint256 hi = _sqrt(tick);
        uint256 lo = _sqrt(tick - 198);
        assertEq(cost, Math.mulDiv(Math.mulDiv(uint256(l) << 96, hi - lo, hi), 1, lo));
        assertApproxEqRel(cost, PoolDepth.moveCost(ONE_USDC_TICK, l, true), 1e12);
    }

    function test_MoveCostZeroOutsideTickRange() public pure {
        assertEq(PoolDepth.moveCost(TickMath.MAX_TICK - 100, 1e20, true), 0);
        assertEq(PoolDepth.moveCost(TickMath.MIN_TICK + 100, 1e20, false), 0);
        assertEq(PoolDepth.moveCost(0, 0, true), 0);
    }

    /// Rounds down: never more than the exact amount from the sqrt prices.
    function testFuzz_MoveCostRoundsDown(int24 tick, uint96 l) public pure {
        tick = int24(bound(tick, -400_000, 400_000));
        uint256 ds = _sqrt(tick + 198) - _sqrt(tick);
        uint256 cost = PoolDepth.moveCost(tick, l, true);
        assertLe(cost * Q96, uint256(l) * ds);
        assertGt((cost + 1) * Q96, uint256(l) * ds);
    }

    /// The same depth costs the same whichever side USDC is on, up to rounding.
    function testFuzz_MoveCostSymmetric(int24 tick, uint96 l) public pure {
        tick = int24(bound(tick, -400_000, 400_000));
        uint256 a = PoolDepth.moveCost(tick, l, true);
        uint256 b = PoolDepth.moveCost(-tick, l, false);
        if (a < 1e9) assertApproxEqAbs(a, b, 2);
        else assertApproxEqRel(a, b, 1e12);
    }

    function testFuzz_MoveCostGrowsWithLiquidity(int24 tick, uint96 l1, uint96 l2, bool side)
        public
        pure
    {
        tick = int24(bound(tick, -400_000, 400_000));
        (uint96 lo, uint96 hi) = l1 < l2 ? (l1, l2) : (l2, l1);
        assertLe(PoolDepth.moveCost(tick, lo, side), PoolDepth.moveCost(tick, hi, side));
    }

    // ------------------------------------------------------ harmonic liquidity

    function testFuzz_HarmonicLiquidityOfConstantLiquidity(uint32 secs, uint128 l) public pure {
        secs = uint32(bound(secs, 1, 30 days));
        l = uint128(bound(l, 1, type(uint96).max));
        uint160 delta = uint160((uint256(secs) << 128) / l);
        uint128 h = PoolDepth.harmonicLiquidity(secs, 0, delta);
        // The cumulative rounds down, so the mean can only come out a little high.
        assertGe(h, l);
        assertApproxEqRel(h, l, 1e9);
    }

    function test_HarmonicLiquidityWrapsAndHandlesZero() public pure {
        uint160 start = type(uint160).max - 5;
        uint160 delta = uint160((uint256(100) << 128) / 1e18);
        uint160 end;
        unchecked {
            end = start + delta;
        }
        assertApproxEqRel(PoolDepth.harmonicLiquidity(100, start, end), 1e18, 1e9);
        assertEq(PoolDepth.harmonicLiquidity(0, 0, 1), 0);
        assertEq(PoolDepth.harmonicLiquidity(100, 7, 7), 0);
    }

    // ------------------------------------------------------------------ read

    function _pool(int24 tick, uint128 l) internal returns (MockLaunchPool) {
        return new MockLaunchPool(address(1), address(2), address(3), 3000, tick, l);
    }

    function test_ReadsMeanTickAndHarmonicLiquidity() public {
        vm.warp(1_800_000_000);
        MockLaunchPool p = _pool(ONE_USDC_TICK, 2e19);
        vm.warp(block.timestamp + 1 hours);
        (bool ok, int24 tick, uint128 l) =
            PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertTrue(ok);
        assertEq(tick, ONE_USDC_TICK);
        assertApproxEqRel(l, 2e19, 1e9);
    }

    /// Liquidity added for the last five minutes of a 30-minute window counts for a sixth.
    function test_RecentLiquidityBarelyCounts() public {
        vm.warp(1_800_000_000);
        MockLaunchPool p = _pool(ONE_USDC_TICK, 1e18);
        vm.warp(block.timestamp + 25 minutes);
        p.setLiquidity(1e24);
        vm.warp(block.timestamp + 5 minutes);
        (bool ok,, uint128 l) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertTrue(ok);
        assertLt(l, 1.21e18);
        assertGt(l, 1.19e18);
    }

    function test_MeanTickRoundsTowardsNegativeInfinity() public {
        vm.warp(1_800_000_000);
        MockLaunchPool p = _pool(-1, 1e18);
        vm.warp(block.timestamp + 29 minutes);
        p.setTick(0);
        vm.warp(block.timestamp + 1 minutes);
        (, int24 tick,) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertEq(tick, -1);
    }

    function test_ReadFailsWithoutHistory() public {
        vm.warp(1_800_000_000);
        MockLaunchPool p = _pool(ONE_USDC_TICK, 1e18);
        vm.warp(block.timestamp + 29 minutes);
        (bool ok,,) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertFalse(ok);
        vm.warp(block.timestamp + 1 hours);
        p.setOldest(uint32(block.timestamp - 10 minutes));
        (ok,,) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertFalse(ok);
        p.setOldest(0);
        p.setObserveFails(true);
        (ok,,) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertFalse(ok);
    }
}
