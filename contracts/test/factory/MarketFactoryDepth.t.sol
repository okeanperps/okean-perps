// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolBand} from "../../src/pricing/PoolBand.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";
import {MarketFactoryTestBase} from "./MarketFactory.t.sol";

/// @notice The launch depth is the lower of the cost to push the price up 2% and to push it
///         down 2%: a pool deep on one side of its price and empty on the other cannot launch.
contract MarketFactoryDepthTest is MarketFactoryTestBase {
    /// The spaced ticks (spacing 60) at or below, and just above, ONE_USDC_TICK.
    int24 internal constant BELOW = -276_360;
    int24 internal constant ABOVE = -276_300;

    function _pool(bool usdcIsToken1) internal returns (MockLaunchPool) {
        if (usdcIsToken1) return pool;
        return _newPool(address(new MockERC20Decimals("T", "T", 18)), false, ONE_USDC_TICK, DEEP);
    }

    function _tier(bool standard) internal pure returns (MarketTiers.Tier) {
        return standard ? MarketTiers.Tier.Standard : MarketTiers.Tier.Guarded;
    }

    /// The time-weighted liquidity the factory reads: the lower of the harmonic mean over the
    /// last 30 minutes and since registration.
    function _timeWeighted(MockLaunchPool p) internal view returns (uint128) {
        IMarketFactory.Registration memory r = factory.registration(address(p));
        uint32[] memory ago = new uint32[](2);
        ago[0] = 30 minutes;
        (, uint160[] memory spl) = p.observe(ago);
        uint256 recent = Math.mulDiv(1800, 1 << 128, spl[1] - spl[0]);
        uint256 watched = Math.mulDiv(
            block.timestamp - r.registeredAt, 1 << 128, spl[1] - r.secondsPerLiquidityX128
        );
        return uint128(Math.min(recent, watched));
    }

    /// All liquidity on one side of the price, in either direction, on either tier and either
    /// token order: the depth is zero and the launch reverts.
    function testFuzz_OneSidedPoolCannotLaunch(bool above, bool usdcIsToken1, bool standard)
        public
    {
        MockLaunchPool p = _pool(usdcIsToken1);
        MarketTiers.Tier tier = _tier(standard);
        // Liquidity only above the price: its lower boundary sits at the price. Only below:
        // its upper boundary sits just above it.
        if (above) p.setTickNet(BELOW, int128(DEEP));
        else p.setTickNet(ABOVE, -int128(DEEP));
        _register(p);
        vm.warp(block.timestamp + MarketTiers.params(tier).minPoolAge);

        (uint256 cost, uint256 cap) = factory.preview(address(p), tier);
        assertEq(cost, 0);
        assertEq(cap, 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                IMarketFactory.InsufficientDepth.selector, 0, MarketTiers.params(tier).minMoveCost
            )
        );
        _tryCreate(p, tier);
    }

    /// Boundaries beyond 2% either side change nothing: the launch reads as before.
    function test_TwoSidedPoolLaunchesAsBefore() public {
        pool.setTickNet(BELOW - 600, int128(DEEP));
        pool.setTickNet(ABOVE + 600, -int128(DEEP));
        _register(pool);
        vm.warp(block.timestamp + 7 days);
        (uint256 cost, uint256 cap) = factory.preview(address(pool), MarketTiers.Tier.Standard);
        (uint256 flatCost, uint256 flatCap) = _expectedCap(pool, MarketTiers.Tier.Standard);
        assertEq(cost, flatCost);
        assertEq(cap, flatCap);
        (address m,) = _createAt(pool, MarketTiers.Tier.Standard);
        assertEq(factory.info(m).maxOpenInterest, flatCap);
    }

    /// A thinner side lowers the depth to exactly the cost at that side's liquidity, and the
    /// launch passes only when that still reaches the tier's minimum.
    function testFuzz_ThinnerSideSetsTheDepth(uint128 thin, bool usdcIsToken1, bool down) public {
        thin = uint128(bound(thin, 0, DEEP));
        MockLaunchPool p = _pool(usdcIsToken1);
        // A second position, DEEP - thin of the in-range liquidity, ends one spacing away on
        // one side, leaving `thin` there.
        if (down) p.setTickNet(BELOW - 60, int128(DEEP - thin));
        else p.setTickNet(ABOVE + 60, -int128(DEEP - thin));
        _register(p);
        vm.warp(block.timestamp + 1 days);

        uint128 l = _timeWeighted(p);
        uint128 band = l > DEEP - thin ? l - (DEEP - thin) : 0;
        uint256 expected = PoolDepth.moveCost(ONE_USDC_TICK, band, usdcIsToken1);
        (uint256 cost,) = factory.preview(address(p), MarketTiers.Tier.Guarded);
        assertEq(cost, expected);
        assertLe(cost, PoolDepth.moveCost(ONE_USDC_TICK, l, usdcIsToken1));

        uint256 minimum = MarketTiers.params(MarketTiers.Tier.Guarded).minMoveCost;
        if (cost < minimum) {
            vm.expectRevert(
                abi.encodeWithSelector(IMarketFactory.InsufficientDepth.selector, cost, minimum)
            );
            _tryCreate(p, MarketTiers.Tier.Guarded);
        } else {
            _tryCreate(p, MarketTiers.Tier.Guarded);
            assertTrue(factory.marketOf(address(p)) != address(0));
        }
    }

    /// A tick table that cannot be read counts as no depth.
    function test_UnreadableTickTableCannotLaunch() public {
        _register(pool);
        vm.warp(block.timestamp + 1 days);
        pool.setTicksFail(true);
        pool.setTickNet(BELOW - 60, 1);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.InsufficientDepth.selector, 0, 10_000e6)
        );
        _tryCreate(pool, MarketTiers.Tier.Guarded);
    }

    /// A pool with a tick spacing below 10 (the 0.01% fee tier spaces ticks by 1) cannot be
    /// registered: its 2% band could hold more boundaries than the depth read takes.
    function testFuzz_NarrowSpacingCannotRegister(int24 spacing) public {
        spacing = int24(bound(spacing, 1, PoolBand.MIN_TICK_SPACING - 1));
        pool.setTickSpacing(spacing);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.TickSpacingTooNarrow.selector, spacing)
        );
        factory.registerPool(address(pool), 0);
    }

    /// Spacing 10, the narrowest allowed, registers.
    function test_SpacingTenRegisters() public {
        pool.setTickSpacing(PoolBand.MIN_TICK_SPACING);
        _register(pool);
        assertGt(factory.registration(address(pool)).registeredAt, 0);
    }

    /// createMarket checks the spacing again, whatever the registration saw.
    function test_NarrowSpacingCannotLaunch() public {
        _register(pool);
        vm.warp(block.timestamp + 1 days);
        pool.setTickSpacing(1);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.TickSpacingTooNarrow.selector, 1));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
    }

    function _createAt(MockLaunchPool p, MarketTiers.Tier tier)
        internal
        returns (address market, address adapter)
    {
        vm.prank(creator);
        return factory.createMarket(address(p), tier, _min(tier));
    }
}
