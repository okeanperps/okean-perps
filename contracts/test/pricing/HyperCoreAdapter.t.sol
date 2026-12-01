// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {HyperCoreAdapter} from "../../src/pricing/HyperCoreAdapter.sol";
import {CappedPriceAdapter} from "../../src/pricing/CappedPriceAdapter.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {IHyperCorePriceSource} from "../../src/pricing/interfaces/IHyperCorePriceSource.sol";
import {MockHyperCorePrices} from "../../src/mocks/MockHyperCorePrices.sol";

contract HyperCoreAdapterTest is Test {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant CAP = 200;
    uint32 internal constant FEED = 7;
    uint256 internal constant T0 = 1_800_000_000;

    MockHyperCorePrices internal prices;
    HyperCoreAdapter internal adapter;
    bytes32 internal source;

    function setUp() public {
        vm.warp(T0);
        prices = new MockHyperCorePrices();
        prices.setPrices(FEED, 100e18, 100e18, T0);
        adapter = new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), FEED, CAP);
        source = bytes32((uint256(uint160(address(prices))) << 32) | FEED);
    }

    function _post(uint256 oracle, uint256 mark, uint256 timestamp) internal {
        prices.setPrices(FEED, oracle, mark, timestamp);
    }

    function _postNow(uint256 price) internal {
        prices.setPrices(FEED, price, price, vm.getBlockTimestamp());
    }

    /// @dev Largest move one update may make: the cap, but never less than one unit.
    function _maxStep(uint256 prev, uint256 cap) internal pure returns (uint256) {
        return Math.max(1, Math.mulDiv(prev, cap, BPS));
    }

    function _inBand(uint256 price, uint256 ref) internal pure returns (bool) {
        return _absDiff(price, ref) <= Math.mulDiv(ref, 200, BPS);
    }

    function _absDiff(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a - b : b - a;
    }

    // ------------------------------------------------------------ construction

    function test_Constants() public view {
        assertEq(adapter.MAX_READING_AGE(), 2 seconds);
        assertEq(adapter.AGREEMENT_BPS(), 100);
        assertEq(adapter.ENTRY_BAND_BPS(), 200);
        assertEq(adapter.MIN_MOVE_CAP_BPS(), 50);
        assertEq(adapter.MAX_MOVE_CAP_BPS(), 1000);
        assertEq(adapter.minUpdateInterval(), 1 seconds);
        assertEq(adapter.staleAfter(), 2 seconds);
        assertEq(adapter.pauseAfter(), 60 minutes);
    }

    function test_PinsSourceAndFeed() public view {
        assertEq(adapter.source(), source);
        assertEq(adapter.priceSource(), address(prices));
        assertEq(adapter.feedId(), FEED);
        assertEq(adapter.moveCapBps(), CAP);
    }

    function test_SeedsFromOraclePrice() public view {
        assertEq(adapter.lastPrice(), 100e18);
        assertEq(adapter.lastUpdatedAt(), T0);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    function test_RevertsOnZeroSourceAddress() public {
        vm.expectRevert(HyperCoreAdapter.ZeroAddress.selector);
        new HyperCoreAdapter(IHyperCorePriceSource(address(0)), FEED, CAP);
    }

    function test_RevertsWhenCapOutOfRange() public {
        IHyperCorePriceSource s = IHyperCorePriceSource(address(prices));
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 0));
        new HyperCoreAdapter(s, FEED, 0);
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 49));
        new HyperCoreAdapter(s, FEED, 49);
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 1001));
        new HyperCoreAdapter(s, FEED, 1001);
    }

    function test_RevertsWhenSeedReadingIsStale() public {
        prices.setPrices(8, 100e18, 100e18, T0 - 3);
        vm.expectRevert(HyperCoreAdapter.ReadingRejected.selector);
        new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 8, CAP);
    }

    function test_RevertsWhenSeedReadingDisagrees() public {
        prices.setPrices(8, 100e18, 102e18, T0);
        vm.expectRevert(HyperCoreAdapter.ReadingRejected.selector);
        new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 8, CAP);
    }

    function test_RevertsWhenFeedHasNoPrice() public {
        vm.expectRevert(HyperCoreAdapter.ReadingRejected.selector);
        new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 9, CAP);
    }

    // ------------------------------------------------------------- staleness

    function test_AcceptsReadingUpToTwoSecondsOld() public {
        vm.warp(T0 + 10);
        _post(101e18, 101e18, T0 + 8);
        assertTrue(adapter.update());
        assertEq(adapter.lastUpdatedAt(), T0 + 8);
    }

    function test_RejectsReadingOlderThanTwoSeconds() public {
        vm.warp(T0 + 10);
        _post(101e18, 101e18, T0 + 7);
        assertFalse(adapter.update());
        assertEq(adapter.lastUpdatedAt(), T0);
        assertEq(adapter.lastPrice(), 100e18);
    }

    function test_RejectsReadingFromTheFuture() public {
        vm.warp(T0 + 10);
        _post(101e18, 101e18, T0 + 11);
        assertFalse(adapter.update());
    }

    function test_RejectsReadingNotNewerThanLastAccepted() public {
        vm.warp(T0 + 10);
        _postNow(101e18);
        assertTrue(adapter.update());
        vm.warp(T0 + 11);
        _post(102e18, 102e18, T0 + 10);
        assertFalse(adapter.update());
        _post(102e18, 102e18, T0 + 9);
        assertFalse(adapter.update());
        assertEq(adapter.lastPrice(), 101e18);
    }

    function test_OneUpdatePerSecond() public {
        vm.warp(T0 + 1);
        _postNow(101e18);
        assertTrue(adapter.update());
        assertFalse(adapter.update());
    }

    function test_StatusByAgeOfLastAcceptedReading() public {
        vm.warp(T0 + 2);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
        vm.warp(T0 + 3);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(T0 + 60 minutes);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(T0 + 60 minutes + 1);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Paused));
    }

    function test_StalenessCountsFromReadingTimeNotUpdateTime() public {
        vm.warp(T0 + 10);
        _post(100e18, 100e18, T0 + 8);
        assertTrue(adapter.update());
        vm.warp(T0 + 11); // reading is 3 s old
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
    }

    function test_RejectedReadingDoesNotRefreshAge() public {
        vm.warp(T0 + 10);
        _post(100e18, 100e18, T0 + 5);
        assertFalse(adapter.update());
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
    }

    // ------------------------------------------------------- reading checks

    function test_OracleAndMarkMustAgreeWithinOnePercent() public {
        vm.warp(T0 + 1);
        _post(100e18, 101e18, vm.getBlockTimestamp());
        assertTrue(adapter.update());

        vm.warp(T0 + 2);
        _post(100e18, 99e18, vm.getBlockTimestamp());
        assertTrue(adapter.update());

        vm.warp(T0 + 3);
        _post(100e18, 101e18 + 1, vm.getBlockTimestamp());
        assertFalse(adapter.update());

        _post(100e18, 99e18 - 1, vm.getBlockTimestamp());
        assertFalse(adapter.update());
    }

    function test_RejectsZeroPrices() public {
        vm.warp(T0 + 1);
        _post(0, 100e18, vm.getBlockTimestamp());
        assertFalse(adapter.update());
        _post(100e18, 0, vm.getBlockTimestamp());
        assertFalse(adapter.update());
    }

    function test_UpdateReturnsFalseWhenSourceReverts() public {
        vm.warp(T0 + 1);
        vm.mockCallRevert(
            address(prices),
            abi.encodeWithSelector(IHyperCorePriceSource.read.selector),
            "unavailable"
        );
        assertFalse(adapter.update());
        assertEq(adapter.lastPrice(), 100e18);
    }

    function test_UsesOraclePriceNotMark() public {
        vm.warp(T0 + 1);
        _post(1005e17, 1010e17, vm.getBlockTimestamp());
        assertTrue(adapter.update());
        assertEq(adapter.lastPrice(), 1005e17);
    }

    // ------------------------------------------------------------- move cap

    function test_ClampsAtCap() public {
        vm.warp(T0 + 1);
        _postNow(110e18);
        assertTrue(adapter.update());
        assertEq(adapter.lastPrice(), 102e18);
        assertEq(adapter.lastRawPrice(), 110e18);
    }

    function test_LargeDropCatchesUpInCappedSteps() public {
        uint256 steps;
        while (adapter.lastPrice() != 50e18) {
            vm.warp(vm.getBlockTimestamp() + 1);
            _postNow(50e18);
            uint256 prev = adapter.lastPrice();
            assertTrue(adapter.update());
            uint256 next = adapter.lastPrice();
            assertLe(prev - next, _maxStep(prev, CAP), "step above cap");
            assertGe(next, 50e18, "stepped past target");
            ++steps;
            assertLt(steps, 100, "no convergence");
        }
        assertEq(steps, 35);
    }

    function test_LongGapFirstUpdateIsStillCapped() public {
        vm.warp(T0 + 3 days);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Paused));
        _postNow(50e18);
        assertTrue(adapter.update());
        assertEq(adapter.lastPrice(), 98e18);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    // ---------------------------------------------------------- pinned reads

    function test_ForeignSourceReverts() public {
        bytes32 otherFeed = bytes32((uint256(uint160(address(prices))) << 32) | 8);
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, otherFeed)
        );
        adapter.markPrice(otherFeed);

        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, otherFeed)
        );
        adapter.checkEntry(otherFeed, 100e18);
    }

    function test_MarkPriceReturnsLastAcceptedAndStatus() public {
        (uint256 price, PriceStatus status) = adapter.markPrice(source);
        assertEq(price, 100e18);
        assertEq(uint256(status), uint256(PriceStatus.Live));
    }

    // ----------------------------------------------------------- entry check

    function test_CheckEntryAgainstFreshOraclePrice() public {
        assertTrue(adapter.checkEntry(source, 100e18));
        assertTrue(adapter.checkEntry(source, 102e18));
        assertTrue(adapter.checkEntry(source, 98e18));
        assertFalse(adapter.checkEntry(source, 102e18 + 1));
        assertFalse(adapter.checkEntry(source, 98e18 - 1));
    }

    function test_CheckEntryFalseOnRejectedReading() public {
        vm.warp(T0 + 3);
        assertFalse(adapter.checkEntry(source, 100e18));
        _post(100e18, 102e18, vm.getBlockTimestamp());
        assertFalse(adapter.checkEntry(source, 100e18));
    }

    // -------------------------------------------------- mark inside entry band

    function test_EntryReferenceIsFreshOraclePrice() public {
        vm.warp(T0 + 1);
        _post(1005e17, 1010e17, vm.getBlockTimestamp());
        (bool ok, uint256 price) = adapter.entryReference(source);
        assertTrue(ok);
        assertEq(price, 1005e17);
    }

    function test_EntryReferenceUnavailableWhenReadingStale() public {
        vm.warp(T0 + 3);
        (bool ok, uint256 price) = adapter.entryReference(source);
        assertFalse(ok);
        assertEq(price, 0);
    }

    function test_EntryReferenceRevertsForForeignSource() public {
        bytes32 foreign = bytes32(uint256(1));
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.entryReference(foreign);
    }

    function test_MarkWithinEntryBandAtStart() public view {
        assertTrue(adapter.markWithinEntryBand(source));
    }

    /// After a -50% crash the view stays false until the capped mark is within 2% of the
    /// fresh oracle price, then turns true and stays true.
    function test_CrashBlocksEntryUntilMarkCatchesUp() public {
        uint256 blockedSteps;
        bool opened;
        for (uint256 i; i < 60; ++i) {
            vm.warp(vm.getBlockTimestamp() + 1);
            _postNow(50e18);
            assertTrue(adapter.update());
            bool inBand = adapter.markWithinEntryBand(source);
            assertEq(inBand, _inBand(adapter.lastPrice(), 50e18));
            if (opened) assertTrue(inBand, "closed again");
            if (inBand) opened = true;
            else ++blockedSteps;
        }
        assertTrue(opened);
        assertEq(blockedSteps, 33);
    }

    function test_MarkWithinEntryBandFalseWhenReadingStale() public {
        vm.warp(T0 + 3);
        assertFalse(adapter.markWithinEntryBand(source));
    }

    function test_MarkWithinEntryBandRevertsForForeignSource() public {
        bytes32 foreign = bytes32(uint256(1));
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.markWithinEntryBand(foreign);
    }

    // ----------------------------------------------------------- tiny prices

    /// At 1 unit, 2% of the price rounds to zero; the step must still be one unit.
    function test_TinyPriceNeverFreezes() public {
        prices.setPrices(8, 1, 1, T0);
        HyperCoreAdapter tiny = new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 8, CAP);
        assertEq(tiny.lastPrice(), 1);

        uint256 steps;
        while (tiny.lastPrice() != 1000) {
            vm.warp(vm.getBlockTimestamp() + 1);
            prices.setPrices(8, 1000, 1000, vm.getBlockTimestamp());
            uint256 prev = tiny.lastPrice();
            assertTrue(tiny.update());
            assertGt(tiny.lastPrice(), prev, "frozen");
            assertLe(tiny.lastPrice() - prev, _maxStep(prev, CAP));
            if (steps == 0) assertEq(tiny.lastPrice(), 2);
            ++steps;
            assertLt(steps, 1000, "no convergence");
        }
    }

    function test_TinyPriceStepsDownByOneUnit() public {
        prices.setPrices(8, 10, 10, T0);
        HyperCoreAdapter tiny = new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 8, CAP);
        for (uint256 expected = 9; expected > 0; --expected) {
            vm.warp(vm.getBlockTimestamp() + 1);
            prices.setPrices(8, 1, 1, vm.getBlockTimestamp());
            assertTrue(tiny.update());
            assertEq(tiny.lastPrice(), expected);
        }
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_TinyPricesAlwaysMove(uint256 start, uint256 target, uint256 cap) public {
        start = bound(start, 1, 1e6);
        target = bound(target, 1, 1e6);
        vm.assume(start != target);
        cap = bound(cap, 50, 1000);
        prices.setPrices(8, start, start, T0);
        HyperCoreAdapter tiny = new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), 8, cap);
        vm.warp(T0 + 1);
        prices.setPrices(8, target, target, vm.getBlockTimestamp());
        assertTrue(tiny.update());
        uint256 next = tiny.lastPrice();
        assertTrue(next != start, "frozen");
        assertLe(_absDiff(start, next), _maxStep(start, cap));
        assertTrue(next >= Math.min(start, target) && next <= Math.max(start, target));
    }

    function testFuzz_ReadingAgeLimit(uint256 age) public {
        age = bound(age, 0, 100);
        vm.warp(T0 + 1000);
        _post(100e18, 100e18, vm.getBlockTimestamp() - age);
        assertEq(adapter.update(), age <= 2);
    }

    function testFuzz_OracleMarkAgreement(uint256 mark) public {
        mark = bound(mark, 90e18, 110e18);
        vm.warp(T0 + 1);
        _post(100e18, mark, vm.getBlockTimestamp());
        assertEq(adapter.update(), _absDiff(100e18, mark) * BPS <= 100e18 * 100);
    }

    function testFuzz_AcceptedMoveNeverExceedsCap(uint256 newPrice, uint256 cap) public {
        cap = bound(cap, 50, 1000);
        newPrice = bound(newPrice, 1, 1e30);
        HyperCoreAdapter a = new HyperCoreAdapter(IHyperCorePriceSource(address(prices)), FEED, cap);
        vm.warp(T0 + 1);
        _postNow(newPrice);
        assertTrue(a.update());
        uint256 next = a.lastPrice();
        assertLe(_absDiff(100e18, next), _maxStep(100e18, cap));
        assertTrue(next >= Math.min(100e18, newPrice) && next <= Math.max(100e18, newPrice));
    }

    function testFuzz_ForeignSourceAlwaysReverts(bytes32 foreign) public {
        vm.assume(foreign != source);
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.markPrice(foreign);
    }
}
