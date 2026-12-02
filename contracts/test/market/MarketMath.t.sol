// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";

/// @dev Every rounding check compares against the exact rational value: amounts the trader
///      receives may only be rounded down, amounts the trader pays only up.
contract MarketMathTest is Test {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant SCALE = 1e30;

    // ---------------------------------------------------------------- notional

    function test_Notional() public pure {
        assertEq(MarketMath.notional(1e18, 2e18, Math.Rounding.Floor), 2e6);
        assertEq(MarketMath.notional(1, 1e18, Math.Rounding.Floor), 0);
        assertEq(MarketMath.notional(1, 1e18, Math.Rounding.Ceil), 1);
    }

    // --------------------------------------------------------------------- pnl

    function test_PnlLongAndShort() public pure {
        assertEq(MarketMath.pnl(int256(1e18), 100e18, 110e18), 10e6);
        assertEq(MarketMath.pnl(-int256(1e18), 100e18, 110e18), -10e6);
        assertEq(MarketMath.pnl(int256(1e18), 100e18, 90e18), -10e6);
        assertEq(MarketMath.pnl(-int256(1e18), 100e18, 90e18), 10e6);
        assertEq(MarketMath.pnl(int256(1e18), 100e18, 100e18), 0);
    }

    function test_PnlRoundsAgainstTrader() public pure {
        // A gain smaller than one unit is rounded down to zero.
        assertEq(MarketMath.pnl(int256(1), 1e18, 2e18), 0);
        // A loss smaller than one unit is rounded up to a full unit.
        assertEq(MarketMath.pnl(int256(1), 2e18, 1e18), -1);
        assertEq(MarketMath.pnl(-int256(1), 1e18, 2e18), -1);
    }

    function testFuzz_PnlIsFlooredExactValue(int128 size, uint96 entry, uint96 fill) public pure {
        vm.assume(size != 0 && size != type(int128).min);
        int256 exact = (int256(size) * (int256(uint256(fill)) - int256(uint256(entry))));
        int256 got = MarketMath.pnl(int256(size), entry, fill);
        // got is the largest integer with got * 1e30 <= exact.
        assertLe(got * int256(SCALE), exact);
        assertGt((got + 1) * int256(SCALE), exact);
    }

    // ------------------------------------------------------------ entry price

    function test_AverageEntry() public pure {
        assertEq(MarketMath.averageEntry(1e18, 100e18, 1e18, 110e18, true), 105e18);
        assertEq(MarketMath.averageEntry(0, 0, 3e18, 99e18, false), 99e18);
    }

    function testFuzz_AverageEntryRoundsAgainstTrader(
        uint96 oldAbs,
        uint96 oldEntry,
        uint96 addAbs,
        uint96 fill,
        bool isLong
    ) public pure {
        vm.assume(addAbs > 0);
        uint256 total = uint256(oldAbs) + addAbs;
        uint256 exactNum = uint256(oldAbs) * oldEntry + uint256(addAbs) * fill;
        uint256 got = MarketMath.averageEntry(oldAbs, oldEntry, addAbs, fill, isLong);
        if (isLong) {
            // Higher entry is worse for a long.
            assertGe(got * total, exactNum);
            if (got > 0) assertLt((got - 1) * total, exactNum);
        } else {
            // Lower entry is worse for a short.
            assertLe(got * total, exactNum);
            assertGt((got + 1) * total, exactNum);
        }
    }

    // ------------------------------------------------------------ leverage

    function test_MaxLeverageSteps() public pure {
        assertEq(MarketMath.maxLeverageBps(5, 0, 100e6), 50_000);
        assertEq(MarketMath.maxLeverageBps(5, 50e6, 100e6), 30_000);
        assertEq(MarketMath.maxLeverageBps(5, 100e6, 100e6), BPS);
        assertEq(MarketMath.maxLeverageBps(5, 150e6, 100e6), BPS);
        assertEq(MarketMath.maxLeverageBps(3, 1, 0), BPS);
        assertEq(MarketMath.maxLeverageBps(3, 25e6, 100e6), 25_000);
    }

    function testFuzz_MaxLeverageNeverRisesWithSkew(
        uint256 maxLev,
        uint256 a,
        uint256 b,
        uint256 cap
    ) public pure {
        maxLev = bound(maxLev, 1, 50);
        cap = bound(cap, 1, 1e18);
        a = bound(a, 0, 2e18);
        b = bound(b, a, 2e18);
        uint256 la = MarketMath.maxLeverageBps(maxLev, a, cap);
        uint256 lb = MarketMath.maxLeverageBps(maxLev, b, cap);
        assertLe(lb, la);
        assertGe(lb, BPS);
        assertLe(la, maxLev * BPS);
        // Rounded against the trader: never above the exact step-down line.
        if (a < cap) assertLe(la * cap, maxLev * BPS * cap - (maxLev - 1) * BPS * a);
    }

    function test_RequiredMarginRoundsUp() public pure {
        assertEq(MarketMath.requiredMargin(1000e6, 30_000), 333_333_334);
        assertEq(MarketMath.requiredMargin(1000e6, 10_000), 1000e6);
    }

    // ------------------------------------------------------------- skew fee

    function test_SkewFeeZeroWhenNotWidening() public pure {
        assertEq(MarketMath.skewFee(50e6, 40e6, 100e6, 50), 0);
        assertEq(MarketMath.skewFee(50e6, 50e6, 100e6, 50), 0);
        assertEq(MarketMath.skewFee(0, 50e6, 0, 50), 0);
    }

    function test_SkewFeeFromZeroToCap() public pure {
        // Average skew ratio over the trade is 1/2, so the fee is half the maximum: 0.25%.
        assertEq(MarketMath.skewFee(0, 1000e6, 1000e6, 50), 2_500_000);
        // 50,000 USDC widening from 0 on a 100,000 USDC cap: 62.5 USDC.
        assertEq(MarketMath.skewFee(0, 50_000e6, 100_000e6, 50), 62_500_000);
    }

    function testFuzz_SkewFeeRoundsUpAndRises(uint64 from, uint64 to, uint64 to2, uint64 cap)
        public
        pure
    {
        vm.assume(cap > 0);
        vm.assume(to > from && to2 >= to);
        uint256 fee = MarketMath.skewFee(from, to, cap, 50);
        uint256 exactNum = 50 * (uint256(to) * to - uint256(from) * from);
        uint256 den = 2 * uint256(cap) * BPS;
        assertGe(fee * den, exactNum);
        assertLt((fee - 1) * den, exactNum);
        assertGe(MarketMath.skewFee(from, to2, cap, 50), fee);
    }

    /// Splitting a trade never pays less than doing it in one go.
    function testFuzz_SkewFeeCannotBeSplitAway(uint64 a, uint64 b, uint64 c, uint64 cap)
        public
        pure
    {
        vm.assume(cap > 0 && a < b && b < c);
        uint256 whole = MarketMath.skewFee(a, c, cap, 50);
        uint256 split = MarketMath.skewFee(a, b, cap, 50) + MarketMath.skewFee(b, c, cap, 50);
        assertGe(split, whole);
        assertLe(split, whole + 1);
    }

    // -------------------------------------------------------------- funding

    function test_FundingIndexDelta() public pure {
        // At the cap: 10 bps of the price per hour.
        assertEq(MarketMath.fundingIndexDelta(100e18, 10, 3600, 100e6, 100e6), 1e17);
        // At 5% of the cap: 0.5 bps per hour.
        assertEq(MarketMath.fundingIndexDelta(100e18, 10, 3600, 5e6, 100e6), 5e15);
        // Skew past the cap pays the capped rate.
        assertEq(MarketMath.fundingIndexDelta(100e18, 10, 3600, 300e6, 100e6), 1e17);
        assertEq(MarketMath.fundingIndexDelta(100e18, 10, 3600, 5e6, 0), 0);
        assertEq(MarketMath.fundingIndexDelta(100e18, 10, 0, 5e6, 100e6), 0);
    }

    function test_FundingOwedRoundsAgainstTrader() public pure {
        assertEq(MarketMath.fundingOwed(100e18, 5e15), 500_000);
        assertEq(MarketMath.fundingOwed(50e18, -5e15), -250_000);
        assertEq(MarketMath.fundingOwed(1, 1), 1); // debt rounds up
        assertEq(MarketMath.fundingOwed(1, -1), 0); // credit rounds down
    }

    function testFuzz_FundingOwedRoundsAgainstTrader(uint96 size, int96 delta) public pure {
        int256 owed = MarketMath.fundingOwed(size, delta);
        int256 exact = int256(uint256(size)) * int256(delta);
        // The trader pays at least, and receives at most, the exact amount.
        assertGe(owed * int256(SCALE), exact);
        assertLt((owed - 1) * int256(SCALE), exact);
    }

    // ---------------------------------------------------------- trading fee

    function test_TradingFee() public pure {
        assertEq(MarketMath.tradingFee(10e18, 100e18, 6), 600_000);
        assertEq(MarketMath.tradingFee(1, 1e18, 6), 1);
    }

    function testFuzz_TradingFeeRoundsUp(uint96 size, uint96 price) public pure {
        uint256 fee = MarketMath.tradingFee(size, price, 6);
        uint256 exactNum = uint256(size) * price * 6;
        assertGe(fee * SCALE * BPS, exactNum);
        if (fee > 0) assertLt((fee - 1) * SCALE * BPS, exactNum);
    }

    // ------------------------------------------------------------ fee split

    function test_TradingFeeSplit() public pure {
        (uint256 v, uint256 i, uint256 t, uint256 c) = MarketMath.splitTradingFee(600_000, 1e18);
        assertEq(v, 300_000);
        assertEq(i, 120_000);
        assertEq(t, 120_000);
        assertEq(c, 60_000);
    }

    function test_InsuranceShareGoesToVaultOnceFull() public pure {
        (uint256 v, uint256 i, uint256 t, uint256 c) = MarketMath.splitTradingFee(600_000, 0);
        assertEq(i, 0);
        assertEq(v, 420_000);
        assertEq(t, 120_000);
        assertEq(c, 60_000);
        (v, i,,) = MarketMath.splitTradingFee(600_000, 50_000);
        assertEq(i, 50_000);
        assertEq(v, 370_000);
    }

    function testFuzz_FeeSplitSumsExactly(uint128 fee, uint128 room) public pure {
        (uint256 v, uint256 i, uint256 t, uint256 c) = MarketMath.splitTradingFee(fee, room);
        assertEq(v + i + t + c, fee);
        assertLe(i, room);
        assertLe(i * BPS, uint256(fee) * 2000);
        assertLe(t * BPS, uint256(fee) * 2000);
        assertLe(c * BPS, uint256(fee) * 1000);
        // The vault gets at least half, plus all rounding dust.
        assertGe(v * BPS, uint256(fee) * 5000);
    }

    // -------------------------------------------------------------- haircut

    function test_HaircutPayout() public pure {
        // Fully backed: paid in full.
        assertEq(MarketMath.haircutPayout(100e6, 1000e6, 500e6), 100e6);
        // Claims of 2,000 against 1,000 of backing: every winner is paid half.
        assertEq(MarketMath.haircutPayout(100e6, 1000e6, 2000e6), 50e6);
        // Never more than the backing itself.
        assertEq(MarketMath.haircutPayout(500e6, 100e6, 50e6), 100e6);
        assertEq(MarketMath.haircutPayout(100e6, 0, 100e6), 0);
    }

    function testFuzz_HaircutNeverOverpays(uint128 owed, uint128 backing, uint128 claims)
        public
        pure
    {
        uint256 paid = MarketMath.haircutPayout(owed, backing, claims);
        assertLe(paid, owed);
        assertLe(paid, backing);
        if (claims > backing) {
            // Scaled by backing / claims, rounded down.
            assertLe(paid * uint256(claims), uint256(owed) * backing);
        } else {
            assertEq(paid, Math.min(owed, backing));
        }
    }

    /// The payout ratio only falls as backing drains, and only falls as claims grow.
    function testFuzz_HaircutMonotone(uint128 owed, uint128 b1, uint128 b2, uint128 c1, uint128 c2)
        public
        pure
    {
        (uint128 bLow, uint128 bHigh) = b1 < b2 ? (b1, b2) : (b2, b1);
        (uint128 cLow, uint128 cHigh) = c1 < c2 ? (c1, c2) : (c2, c1);
        assertLe(
            MarketMath.haircutPayout(owed, bLow, cLow), MarketMath.haircutPayout(owed, bHigh, cLow)
        );
        assertLe(
            MarketMath.haircutPayout(owed, bLow, cHigh), MarketMath.haircutPayout(owed, bLow, cLow)
        );
    }
}
