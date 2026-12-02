// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SignedMath} from "@openzeppelin/contracts/utils/math/SignedMath.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PerpMarketTestBase} from "./PerpMarket.t.sol";

/// @notice The read-only views for leverage, funding rate and liquidation price, each checked
///         against the behaviour it describes.
contract MarketViewsTest is PerpMarketTestBase {
    uint256 internal constant PRICE = 100e18;

    /// Size of `notional` USDC at `price`.
    function _sizeFor(uint256 notional, uint256 price) internal pure returns (uint256) {
        return Math.mulDiv(notional, MarketMath.SCALE, price);
    }

    // ------------------------------------------------------------- leverage

    function test_MaxLeverageFullOnEmptyBook() public view {
        assertEq(market.maxLeverageBps(true), 5 * 10_000);
        assertEq(market.maxLeverageBps(false), 5 * 10_000);
    }

    function test_MaxLeverageStepsDownForCrowdedSideOnly() public {
        _buy(market, alice, _sizeFor(40_000e6, PRICE));
        uint256 skewN = MarketMath.notional(market.longSize(), PRICE, Math.Rounding.Ceil);
        uint256 expected = MarketMath.maxLeverageBps(5, skewN, market.skewCap());
        assertEq(market.maxLeverageBps(true), expected);
        assertLt(expected, 5 * 10_000);
        assertEq(market.maxLeverageBps(false), 5 * 10_000);
    }

    function test_MaxLeverageOneXAtSkewCap() public {
        // A skew cap of zero (no backing) leaves the crowded side at 1x.
        _buy(market, alice, _sizeFor(10_000e6, PRICE));
        uint256 skewN = MarketMath.notional(market.longSize(), PRICE, Math.Rounding.Ceil);
        assertEq(MarketMath.maxLeverageBps(5, skewN, 0), 10_000);
        assertEq(MarketMath.maxLeverageBps(5, market.skewCap(), market.skewCap()), 10_000);
    }

    /// The crowded side's free margin is held back at exactly the reported leverage.
    function testFuzz_MaxLeverageMatchesFreeMargin(uint256 notional, bool long) public {
        notional = bound(notional, 10e6, 50_000e6);
        uint256 size = _sizeFor(notional, PRICE);
        if (long) _buy(market, alice, size);
        else _sell(market, alice, size);

        uint256 lev = market.maxLeverageBps(long);
        uint256 n = MarketMath.notional(size, PRICE, Math.Rounding.Ceil);
        uint256 required = MarketMath.requiredMargin(n, lev);
        uint256 m = market.margin(alice);
        uint256 free = m > required ? m - required : 0;
        assertEq(market.withdrawable(alice), free);

        if (free > 0) {
            vm.prank(alice);
            market.withdrawMargin(free);
        }
        vm.prank(alice);
        vm.expectRevert();
        market.withdrawMargin(1);
    }

    // ------------------------------------------------------------- funding

    function test_FundingRateZeroWhenBalanced() public {
        assertEq(market.fundingRate(), 0);
        uint256 size = _sizeFor(5000e6, PRICE);
        _buy(market, alice, size);
        _sell(market, bob, size);
        assertEq(market.fundingRate(), 0);
    }

    function test_FundingRateMatchesIndexMath() public {
        _buy(market, alice, _sizeFor(25_000e6, PRICE));
        uint256 skewN = MarketMath.notional(market.longSize(), PRICE, Math.Rounding.Ceil);
        uint256 expected = MarketMath.fundingIndexDelta(1e18, 10, 1 hours, skewN, market.skewCap());
        assertEq(market.fundingRate(), int256(expected));
        // A quarter of the cap: a quarter of the 0.1% hourly maximum.
        assertApproxEqAbs(market.fundingRate(), 0.00025e18, 1e12);
    }

    /// The index move funding actually makes over `dt` is the reported rate, prorated.
    function testFuzz_FundingRateMatchesAccrual(uint256 notional, uint256 dt, bool long) public {
        notional = bound(notional, 10e6, 50_000e6);
        dt = bound(dt, 1, 30 days);
        uint256 size = _sizeFor(notional, PRICE);
        if (long) _buy(market, alice, size);
        else _sell(market, alice, size);

        int256 rate = market.fundingRate();
        assertTrue(long ? rate > 0 : rate < 0, "the crowded side pays");

        int256 before = long ? market.longFundingIndex() : market.shortFundingIndex();
        skip(dt);
        market.settleFunding(alice);
        int256 moved = (long ? market.longFundingIndex() : market.shortFundingIndex()) - before;

        uint256 expected = Math.mulDiv(SignedMath.abs(rate), PRICE * dt, 1e18 * 1 hours);
        uint256 tolerance = PRICE * dt / (1e18 * 1 hours) + 1;
        assertGt(moved, 0);
        assertApproxEqAbs(uint256(moved), expected, tolerance);
    }

    // ------------------------------------------------- liquidation price

    function test_LiquidationPriceNoPosition() public view {
        (bool ok, uint256 price) = market.liquidationPrice(alice);
        assertFalse(ok);
        assertEq(price, 0);
        (ok,) = market.liquidationPriceFor(0, PRICE, 1000e6);
        assertFalse(ok);
    }

    function test_LiquidationPriceNoneForFullyMarginedLong() public view {
        // 1 token at 100 USDC with 100 USDC of margin: no positive price liquidates it.
        (bool ok,) = market.liquidationPriceFor(1e18, PRICE, 100e6);
        assertFalse(ok);
        (ok,) = market.liquidationPriceFor(1e18, PRICE, 1000e6);
        assertFalse(ok);
    }

    function test_LiquidationPriceNoneAboveMaxPrice() public view {
        (bool ok,) = market.liquidationPriceFor(-1, market.MAX_PRICE(), 1_000_000e6);
        assertFalse(ok);
    }

    function test_LiquidationPriceForKnownPositions() public view {
        // Standard tier, 10% maintenance. Long 100 tokens at 100 with 2,000 USDC:
        // (10,000 - 2,000) / (100 * 0.9) = 88.888...
        (bool ok, uint256 price) = market.liquidationPriceFor(100e18, PRICE, 2000e6);
        assertTrue(ok);
        assertEq(price, 88_888_888_888_888_888_888);
        // Short 100 tokens at 100 with 2,000 USDC: (10,000 + 2,000) / (100 * 1.1) = 109.0909...
        (ok, price) = market.liquidationPriceFor(-100e18, PRICE, 2000e6);
        assertTrue(ok);
        assertEq(price, 109_090_909_090_909_090_910);
    }

    /// At the reported price the account is liquidatable and liquidate succeeds; one basis
    /// point inside it, it is not.
    function testFuzz_LiquidationPriceIsTheBoundary(uint256 notional, uint256 price, bool long)
        public
    {
        price = bound(price, 1e16, 1e22);
        notional = bound(notional, 21_000e6, 50_000e6);
        adapter.setPrice(price);
        uint256 size = _sizeFor(notional, price);
        if (long) _buy(market, alice, size);
        else _sell(market, alice, size);

        (bool ok, uint256 liqPrice) = market.liquidationPrice(alice);
        assertTrue(ok);
        (int256 s, uint256 entry,) = market.positions(alice);
        (bool okFor, uint256 forPrice) = market.liquidationPriceFor(s, entry, market.margin(alice));
        assertTrue(okFor);
        assertEq(forPrice, liqPrice);

        uint256 inside = long
            ? liqPrice + Math.mulDiv(liqPrice, 1, 10_000, Math.Rounding.Ceil)
            : liqPrice - Math.mulDiv(liqPrice, 1, 10_000, Math.Rounding.Ceil);
        adapter.setPrice(inside);
        assertFalse(market.isLiquidatable(alice), "healthy one basis point inside");

        adapter.setPrice(liqPrice);
        assertTrue(market.isLiquidatable(alice), "liquidatable at the reported price");
        vm.prank(carol);
        IPerpMarket.LiquidationResult memory r = market.liquidate(alice);
        assertTrue(r.sizeClosed != 0);
    }

    /// Pending funding counts: the view equals the price after settling it.
    function test_LiquidationPriceIncludesPendingFunding() public {
        _buy(market, alice, _sizeFor(40_000e6, PRICE));
        (, uint256 before) = market.liquidationPrice(alice);
        skip(5 days);
        assertGt(market.pendingFunding(alice), 0);
        (bool ok, uint256 pending) = market.liquidationPrice(alice);
        assertTrue(ok);
        assertGt(pending, before, "a long that owes funding is liquidated sooner");

        market.settleFunding(alice);
        (, uint256 settled) = market.liquidationPrice(alice);
        assertEq(settled, pending);
    }

    function test_GuardedTierUsesItsMaintenance() public {
        // A fresh market on the Guarded tier; no backing is needed to read the view.
        // Guarded, 16.67% maintenance: long 100 at 100 with 2,000 USDC
        // -> (10,000 - 2,000) * 10,000 / (100 * 8,333) = 96.003...
        IPerpMarket guarded = _newMarket(MarketTiers.Tier.Guarded, MAX_OI);
        (bool ok, uint256 price) = guarded.liquidationPriceFor(100e18, PRICE, 2000e6);
        assertTrue(ok);
        assertEq(price, Math.mulDiv(8000e36, 10_000, 100e18 * 8333, Math.Rounding.Ceil) - 1);
    }
}
