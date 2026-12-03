// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {CappedPriceAdapter} from "../../src/pricing/CappedPriceAdapter.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {IUniswapV3PoolOracle} from "../../src/pricing/interfaces/IUniswapV3PoolOracle.sol";
import {TickPrice} from "../../src/pricing/TickPrice.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockTwapPool} from "../mocks/MockTwapPool.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

contract PoolTwapAdapterTest is Test {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant CAP = 200; // 2% per update
    uint256 internal constant SHARE = 5000; // open-interest cap: half the cost to move 2%
    int24 internal constant ONE_DOLLAR = -276_324; // 18-decimal token, USDC as token1
    int24 internal constant HALF = -6932; // ticks for roughly -50%

    TestUSDC internal usdc;
    MockERC20Decimals internal token;
    MockTwapPool internal pool;
    PoolTwapAdapter internal adapter;
    bytes32 internal source;

    event PriceUpdated(uint256 rawPrice, uint256 acceptedPrice, uint256 priceTime, bool clamped);

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        token = new MockERC20Decimals("Base", "BASE", 18);
        pool = new MockTwapPool(address(token), address(usdc), ONE_DOLLAR);
        vm.warp(vm.getBlockTimestamp() + 30 minutes);
        adapter = _deploy(pool, CAP);
        source = bytes32(uint256(uint160(address(pool))));
    }

    // ------------------------------------------------------------------ helpers

    function _deploy(MockTwapPool p, uint256 cap) internal returns (PoolTwapAdapter) {
        return new PoolTwapAdapter(IUniswapV3PoolOracle(address(p)), address(usdc), cap, SHARE);
    }

    function _price(int24 tick) internal pure returns (uint256) {
        return TickPrice.quotePrice(tick, true, 18, 6);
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

    function _hold(uint256 secs) internal {
        vm.warp(vm.getBlockTimestamp() + secs);
    }

    // ---------------------------------------------------------------- constants

    function test_Constants() public view {
        assertEq(adapter.MIN_MOVE_CAP_BPS(), 50);
        assertEq(adapter.MAX_MOVE_CAP_BPS(), 1000);
        assertEq(adapter.MARK_WINDOW(), 30 minutes);
        assertEq(adapter.ENTRY_WINDOW(), 5 minutes);
        assertEq(adapter.ENTRY_BAND_BPS(), 200);
        assertEq(adapter.minUpdateInterval(), 30 seconds);
        assertEq(adapter.staleAfter(), 10 minutes);
        assertEq(adapter.pauseAfter(), 60 minutes);
    }

    // ------------------------------------------------------------- construction

    function test_PinsPoolAtCreation() public view {
        assertEq(adapter.source(), source);
        assertEq(adapter.pool(), address(pool));
        assertEq(adapter.usdc(), address(usdc));
        assertEq(adapter.baseToken(), address(token));
        assertEq(adapter.moveCapBps(), CAP);
    }

    function test_SeedsFromMarkTwap() public view {
        assertEq(adapter.lastPrice(), _price(ONE_DOLLAR));
        assertEq(adapter.lastRawPrice(), _price(ONE_DOLLAR));
        assertEq(adapter.lastUpdatedAt(), vm.getBlockTimestamp());
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    function test_SeedIsAveragedOverThirtyMinutes() public {
        MockTwapPool p = new MockTwapPool(address(token), address(usdc), ONE_DOLLAR - 1000);
        _hold(15 minutes);
        p.setTick(ONE_DOLLAR + 1000);
        _hold(15 minutes);
        PoolTwapAdapter a = _deploy(p, CAP);
        assertEq(a.lastPrice(), _price(ONE_DOLLAR));
    }

    function test_AveragesRoundTowardNegativeTicks() public {
        MockTwapPool p = new MockTwapPool(address(token), address(usdc), -11);
        _hold(30 minutes - 1);
        p.setTick(-10);
        _hold(1);
        PoolTwapAdapter a = _deploy(p, CAP);
        // Average tick is -10.99..., which rounds down to -11.
        assertEq(a.lastPrice(), _price(-11));
    }

    function test_PricesWithUsdcAsToken0() public {
        MockTwapPool p = new MockTwapPool(address(usdc), address(token), -ONE_DOLLAR);
        _hold(30 minutes);
        PoolTwapAdapter a = _deploy(p, CAP);
        assertEq(a.baseToken(), address(token));
        assertApproxEqRel(a.lastPrice(), 1e18, 1e13);
    }

    function test_RevertsWhenCapBelowMinimum() public {
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 49));
        _deploy(pool, 49);
    }

    function test_RevertsWhenCapIsZero() public {
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 0));
        _deploy(pool, 0);
    }

    function test_RevertsWhenCapAboveMaximum() public {
        vm.expectRevert(abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, 1001));
        _deploy(pool, 1001);
    }

    function test_AcceptsCapAtBothBounds() public {
        assertEq(_deploy(pool, 50).moveCapBps(), 50);
        assertEq(_deploy(pool, 1000).moveCapBps(), 1000);
    }

    function test_RevertsOnZeroPool() public {
        vm.expectRevert(CappedPriceAdapter.ZeroSource.selector);
        new PoolTwapAdapter(IUniswapV3PoolOracle(address(0)), address(usdc), CAP, SHARE);
    }

    function test_RevertsOnZeroUsdc() public {
        vm.expectRevert(PoolTwapAdapter.ZeroAddress.selector);
        new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(0), CAP, SHARE);
    }

    function test_RevertsWhenPoolHasNoUsdcSide() public {
        MockERC20Decimals other = new MockERC20Decimals("Other", "OTH", 18);
        MockTwapPool p = new MockTwapPool(address(token), address(other), 0);
        _hold(30 minutes);
        vm.expectRevert(abi.encodeWithSelector(PoolTwapAdapter.NotUsdcPool.selector, address(p)));
        _deploy(p, CAP);
    }

    function test_RevertsWhenHistoryIsShorterThanMarkWindow() public {
        MockTwapPool p = new MockTwapPool(address(token), address(usdc), ONE_DOLLAR);
        _hold(30 minutes - 1);
        vm.expectRevert(PoolTwapAdapter.InsufficientHistory.selector);
        _deploy(p, CAP);
    }

    function test_RevertsWhenPoolCannotAnswer() public {
        pool.setObserveFails(true);
        vm.expectRevert(PoolTwapAdapter.InsufficientHistory.selector);
        _deploy(pool, CAP);
    }

    function test_RevertsOnTokenWithMoreThan18Decimals() public {
        MockERC20Decimals wide = new MockERC20Decimals("Wide", "WIDE", 24);
        MockTwapPool p = new MockTwapPool(address(wide), address(usdc), 0);
        _hold(30 minutes);
        vm.expectRevert(abi.encodeWithSelector(PoolTwapAdapter.UnsupportedDecimals.selector, 24));
        _deploy(p, CAP);
    }

    // ------------------------------------------------------------ never spot

    function test_NeverReadsSpot() public {
        vm.expectCall(address(pool), abi.encodeWithSelector(MockTwapPool.slot0.selector), 0);
        _hold(30 seconds);
        adapter.update();
        adapter.checkEntry(source, 1e18);
        adapter.entryTwap(source);
        _deploy(pool, CAP);
    }

    // ------------------------------------------------------------------ update

    function test_UpdateWithinCapAcceptsTwap() public {
        pool.setTick(ONE_DOLLAR + 100); // about +1%
        _hold(30 minutes);
        uint256 raw = _price(ONE_DOLLAR + 100);

        vm.expectEmit(false, false, false, true, address(adapter));
        emit PriceUpdated(raw, raw, vm.getBlockTimestamp(), false);
        assertTrue(adapter.update());

        assertEq(adapter.lastPrice(), raw);
        assertEq(adapter.lastRawPrice(), raw);
        assertEq(adapter.lastUpdatedAt(), vm.getBlockTimestamp());
    }

    function test_UpdateClampsUpAtCap() public {
        uint256 prev = adapter.lastPrice();
        pool.setTick(ONE_DOLLAR + 953); // about +10%
        _hold(30 minutes);
        uint256 raw = _price(ONE_DOLLAR + 953);
        uint256 capped = prev + _maxStep(prev, CAP);

        vm.expectEmit(false, false, false, true, address(adapter));
        emit PriceUpdated(raw, capped, vm.getBlockTimestamp(), true);
        assertTrue(adapter.update());

        assertEq(adapter.lastPrice(), capped);
        assertEq(adapter.lastRawPrice(), raw);
    }

    function test_UpdateClampsDownAtCap() public {
        uint256 prev = adapter.lastPrice();
        pool.setTick(ONE_DOLLAR - 1054); // about -10%
        _hold(30 minutes);
        assertTrue(adapter.update());
        assertEq(adapter.lastPrice(), prev - _maxStep(prev, CAP));
    }

    function test_UpdateBeforeMinIntervalIsRejected() public {
        pool.setTick(ONE_DOLLAR + 100);
        uint256 seededAt = adapter.lastUpdatedAt();
        uint256 seeded = adapter.lastPrice();

        _hold(29 seconds);
        assertFalse(adapter.update());
        assertEq(adapter.lastPrice(), seeded);
        assertEq(adapter.lastUpdatedAt(), seededAt);

        _hold(1 seconds);
        assertTrue(adapter.update());
        assertEq(adapter.lastUpdatedAt(), vm.getBlockTimestamp());
    }

    function test_OnlyOneUpdatePerInterval() public {
        pool.setTick(ONE_DOLLAR + 953);
        _hold(30 minutes);
        assertTrue(adapter.update());
        uint256 afterFirst = adapter.lastPrice();
        assertFalse(adapter.update());
        _hold(29 seconds);
        assertFalse(adapter.update());
        assertEq(adapter.lastPrice(), afterFirst);
    }

    function test_UpdateReturnsFalseWhenPoolCannotAnswer() public {
        _hold(30 seconds);
        pool.setObserveFails(true);
        uint256 before = adapter.lastPrice();
        assertFalse(adapter.update());
        assertEq(adapter.lastPrice(), before);
    }

    function test_AnyoneCanUpdate() public {
        _hold(30 seconds);
        vm.prank(makeAddr("anyone"));
        assertTrue(adapter.update());
    }

    // --------------------------------------------------------------- catch-up

    /// A 50% drop is followed step by step, each step at most the cap, never past the target.
    function test_LargeDropCatchesUpInCappedSteps() public {
        pool.setTick(ONE_DOLLAR + HALF);
        _hold(30 minutes);
        uint256 target = _price(ONE_DOLLAR + HALF);

        uint256 steps;
        while (adapter.lastPrice() != target) {
            uint256 prev = adapter.lastPrice();
            assertTrue(adapter.update());
            uint256 next = adapter.lastPrice();
            assertLe(prev - next, _maxStep(prev, CAP), "step above cap");
            assertGe(next, target, "stepped past target");
            ++steps;
            _hold(30 seconds);
            assertLt(steps, 100, "no convergence");
        }
        // ln(0.5) / ln(0.98) is about 34.3, so 35 capped steps.
        assertEq(steps, 35);
    }

    /// Same drop, but updates start at once while the 30-minute average is still moving.
    function test_LargeDropWhileAverageMovesNeverExceedsCap() public {
        pool.setTick(ONE_DOLLAR + HALF);
        for (uint256 i; i < 120; ++i) {
            _hold(30 seconds);
            uint256 prev = adapter.lastPrice();
            assertTrue(adapter.update());
            uint256 next = adapter.lastPrice();
            uint256 raw = adapter.lastRawPrice();
            assertLe(_absDiff(prev, next), _maxStep(prev, CAP), "step above cap");
            assertTrue(next >= Math.min(prev, raw) && next <= Math.max(prev, raw), "overshoot");
        }
        assertEq(adapter.lastPrice(), _price(ONE_DOLLAR + HALF));
    }

    function test_LargePumpCatchesUpInCappedSteps() public {
        pool.setTick(ONE_DOLLAR - HALF); // about +100%
        _hold(30 minutes);
        uint256 target = _price(ONE_DOLLAR - HALF);
        uint256 steps;
        while (adapter.lastPrice() != target) {
            uint256 prev = adapter.lastPrice();
            assertTrue(adapter.update());
            assertLe(adapter.lastPrice() - prev, _maxStep(prev, CAP));
            assertLe(adapter.lastPrice(), target);
            ++steps;
            _hold(30 seconds);
            assertLt(steps, 100, "no convergence");
        }
        // ln(2) / ln(1.02) is about 35.0, so 36 capped steps.
        assertEq(steps, 36);
    }

    /// After a long gap, the first update still moves at most the cap.
    function test_LongGapFirstUpdateIsStillCapped() public {
        uint256 prev = adapter.lastPrice();
        pool.setTick(ONE_DOLLAR + HALF);
        _hold(3 days);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Paused));

        assertTrue(adapter.update());
        assertEq(adapter.lastPrice(), prev - _maxStep(prev, CAP));
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    // -------------------------------------------------------------- staleness

    function test_StatusByAgeOfLastAcceptedUpdate() public {
        uint256 t0 = adapter.lastUpdatedAt();
        vm.warp(t0 + 10 minutes);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
        vm.warp(t0 + 10 minutes + 1);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(t0 + 60 minutes);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(t0 + 60 minutes + 1);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Paused));
    }

    function test_RejectedUpdateDoesNotRefreshAge() public {
        uint256 t0 = adapter.lastUpdatedAt();
        pool.setObserveFails(true);
        vm.warp(t0 + 9 minutes);
        assertFalse(adapter.update());
        vm.warp(t0 + 10 minutes + 1);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(t0 + 60 minutes + 1);
        assertFalse(adapter.update());
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Paused));

        pool.setObserveFails(false);
        assertTrue(adapter.update());
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    function test_ClampedUpdateStillCountsAsAccepted() public {
        pool.setTick(ONE_DOLLAR + HALF);
        _hold(30 minutes);
        uint256 t0 = vm.getBlockTimestamp();
        assertTrue(adapter.update());
        assertEq(adapter.lastUpdatedAt(), t0);
        vm.warp(t0 + 10 minutes);
        assertEq(uint256(adapter.status()), uint256(PriceStatus.Live));
    }

    // ------------------------------------------------------------ pinned reads

    function test_MarkPriceReturnsLastAcceptedAndStatus() public {
        (uint256 price, PriceStatus status) = adapter.markPrice(source);
        assertEq(price, adapter.lastPrice());
        assertEq(uint256(status), uint256(PriceStatus.Live));
        _hold(61 minutes);
        (, status) = adapter.markPrice(source);
        assertEq(uint256(status), uint256(PriceStatus.Paused));
    }

    function test_MarkPriceRevertsForForeignSource() public {
        MockTwapPool other = new MockTwapPool(address(token), address(usdc), ONE_DOLLAR);
        bytes32 foreign = bytes32(uint256(uint160(address(other))));
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.markPrice(foreign);
    }

    function test_EntryReadsRevertForForeignSource() public {
        bytes32 foreign = bytes32(uint256(1));
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.checkEntry(foreign, 1e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.entryTwap(foreign);
    }

    // ------------------------------------------------------------ entry check

    function test_EntryTwapIsFiveMinuteAverage() public {
        pool.setTick(ONE_DOLLAR + 400);
        _hold(5 minutes);
        (bool ok, uint256 price) = adapter.entryTwap(source);
        assertTrue(ok);
        assertEq(price, _price(ONE_DOLLAR + 400));
    }

    function test_CheckEntryAcceptsWithinTwoPercent() public {
        (, uint256 ref) = adapter.entryTwap(source);
        assertTrue(adapter.checkEntry(source, ref));
        assertTrue(adapter.checkEntry(source, ref + ref * 2 / 100));
        assertTrue(adapter.checkEntry(source, ref - ref * 2 / 100));
        assertFalse(adapter.checkEntry(source, ref * 10_201 / 10_000));
        assertFalse(adapter.checkEntry(source, ref * 9799 / 10_000));
        assertFalse(adapter.checkEntry(source, 0));
    }

    function test_CheckEntryUsesFiveMinuteNotThirtyMinuteAverage() public {
        pool.setTick(ONE_DOLLAR + 488); // about +5%
        _hold(5 minutes);
        uint256 moved = _price(ONE_DOLLAR + 488);
        assertTrue(adapter.checkEntry(source, moved));
        assertFalse(adapter.checkEntry(source, _price(ONE_DOLLAR)));
    }

    function test_CheckEntryFalseWhenPoolCannotAnswer() public {
        pool.setObserveFails(true);
        assertFalse(adapter.checkEntry(source, _price(ONE_DOLLAR)));
        (bool ok,) = adapter.entryTwap(source);
        assertFalse(ok);
    }

    // --------------------------------------------------- mark inside entry band

    function test_EntryReferenceIsFiveMinuteAverage() public {
        pool.setTick(ONE_DOLLAR + 400);
        _hold(5 minutes);
        (bool ok, uint256 price) = adapter.entryReference(source);
        assertTrue(ok);
        assertEq(price, _price(ONE_DOLLAR + 400));
        (, uint256 twap) = adapter.entryTwap(source);
        assertEq(price, twap);
    }

    function test_EntryReferenceUnavailableWhenPoolCannotAnswer() public {
        pool.setObserveFails(true);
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

    /// Right after a crash the 5-minute average has moved and the capped mark has not.
    function test_CrashTakesMarkOutOfEntryBand() public {
        pool.setTick(ONE_DOLLAR + HALF);
        _hold(5 minutes);
        assertTrue(adapter.update());
        assertFalse(adapter.markWithinEntryBand(source));
    }

    /// After a -50% crash the view stays false until the capped mark is within 2% of the
    /// 5-minute average, then turns true and stays true.
    function test_CrashBlocksEntryUntilMarkCatchesUp() public {
        pool.setTick(ONE_DOLLAR + HALF);
        _hold(30 minutes);
        (, uint256 ref) = adapter.entryTwap(source);
        assertFalse(adapter.markWithinEntryBand(source));

        uint256 blockedSteps;
        bool opened;
        for (uint256 i; i < 60; ++i) {
            assertTrue(adapter.update());
            bool inBand = adapter.markWithinEntryBand(source);
            assertEq(inBand, _inBand(adapter.lastPrice(), ref));
            if (opened) assertTrue(inBand, "closed again");
            if (inBand) opened = true;
            else ++blockedSteps;
            _hold(30 seconds);
        }
        assertTrue(opened);
        // The mark must fall by 0.98 per step to about 0.51 before it is inside the band.
        assertEq(blockedSteps, 33);
    }

    function test_MarkWithinEntryBandFalseWhenPoolCannotAnswer() public {
        pool.setObserveFails(true);
        assertFalse(adapter.markWithinEntryBand(source));
    }

    function test_MarkWithinEntryBandRevertsForForeignSource() public {
        bytes32 foreign = bytes32(uint256(1));
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.markWithinEntryBand(foreign);
    }

    // ------------------------------------------------------------------- fuzz

    function testFuzz_MarkWithinEntryBandMatchesDefinition(int24 tickMove, uint32 hold) public {
        tickMove = int24(bound(tickMove, -20_000, 20_000));
        hold = uint32(bound(hold, 30, 2 hours));
        pool.setTick(ONE_DOLLAR + tickMove);
        _hold(hold);
        adapter.update();
        (, uint256 ref) = adapter.entryTwap(source);
        assertEq(adapter.markWithinEntryBand(source), _inBand(adapter.lastPrice(), ref));
    }

    function testFuzz_AcceptedMoveNeverExceedsCap(int24 tickMove, uint32 hold, uint256 cap) public {
        cap = bound(cap, 50, 1000);
        tickMove = int24(bound(tickMove, -100_000, 100_000));
        hold = uint32(bound(hold, 30, 7 days));
        PoolTwapAdapter a = _deploy(pool, cap);

        uint256 prev = a.lastPrice();
        pool.setTick(ONE_DOLLAR + tickMove);
        _hold(hold);
        assertTrue(a.update());

        uint256 next = a.lastPrice();
        uint256 raw = a.lastRawPrice();
        assertLe(_absDiff(prev, next), _maxStep(prev, cap));
        assertTrue(next >= Math.min(prev, raw) && next <= Math.max(prev, raw));
        if (_absDiff(prev, raw) <= _maxStep(prev, cap)) assertEq(next, raw);
    }

    function testFuzz_PathOfUpdatesStaysWithinCap(uint256 seed) public {
        int24 tick = ONE_DOLLAR;
        for (uint256 i; i < 25; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            tick = int24(bound(int256(tick) + int256(r % 4001) - 2000, -400_000, -150_000));
            pool.setTick(tick);
            _hold(1 + (r >> 128) % 2 hours);

            uint256 prev = adapter.lastPrice();
            uint256 prevAt = adapter.lastUpdatedAt();
            bool accepted = adapter.update();
            uint256 next = adapter.lastPrice();

            assertLe(_absDiff(prev, next), _maxStep(prev, CAP));
            assertEq(accepted, vm.getBlockTimestamp() >= prevAt + 30 seconds);
            if (!accepted) {
                assertEq(next, prev);
                assertEq(adapter.lastUpdatedAt(), prevAt);
            }
        }
    }

    function testFuzz_StatusFollowsAge(uint32 age) public {
        uint256 t0 = adapter.lastUpdatedAt();
        vm.warp(t0 + age);
        PriceStatus expected = age > 60 minutes
            ? PriceStatus.Paused
            : (age > 10 minutes ? PriceStatus.CloseOnly : PriceStatus.Live);
        assertEq(uint256(adapter.status()), uint256(expected));
    }

    function testFuzz_StatusNeverImprovesWithoutUpdate(uint32 a, uint32 b) public {
        uint256 t0 = adapter.lastUpdatedAt();
        (uint32 early, uint32 late) = a < b ? (a, b) : (b, a);
        vm.warp(t0 + early);
        uint256 s1 = uint256(adapter.status());
        vm.warp(t0 + late);
        assertGe(uint256(adapter.status()), s1);
    }

    function testFuzz_EntryBandIsSymmetric(uint256 offsetBps, int24 tick) public {
        offsetBps = bound(offsetBps, 0, 400);
        tick = int24(bound(tick, -400_000, -150_000));
        pool.setTick(tick);
        _hold(5 minutes);
        (, uint256 ref) = adapter.entryTwap(source);
        bool up = adapter.checkEntry(source, ref * (BPS + offsetBps) / BPS);
        bool down = adapter.checkEntry(source, ref * (BPS - offsetBps) / BPS);
        if (offsetBps < 200) {
            assertTrue(up && down);
        } else if (offsetBps > 200) {
            assertFalse(up || down);
        } else {
            assertTrue(up);
        }
    }

    // ------------------------------------------------------ live open-interest cap

    function _launchPool(uint128 l) internal returns (MockLaunchPool p, PoolTwapAdapter a) {
        p = new MockLaunchPool(address(token), address(usdc), address(1), 3000, ONE_DOLLAR, l);
        _hold(30 minutes);
        a = new PoolTwapAdapter(IUniswapV3PoolOracle(address(p)), address(usdc), CAP, SHARE);
    }

    function test_RejectsOpenInterestShareOutOfRange() public {
        vm.expectRevert(
            abi.encodeWithSelector(PoolTwapAdapter.InvalidOpenInterestShare.selector, 0)
        );
        new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(usdc), CAP, 0);
        vm.expectRevert(
            abi.encodeWithSelector(PoolTwapAdapter.InvalidOpenInterestShare.selector, 10_001)
        );
        new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(usdc), CAP, 10_001);
        assertEq(adapter.openInterestShareBps(), SHARE);
    }

    /// The live cap is the share of the cost to move 2% at the last 30 minutes' mean tick and
    /// harmonic liquidity.
    function test_OpenInterestCapFollowsRecentLiquidity() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        bytes32 src = a.source();
        (bool ok, uint256 cap) = a.openInterestCap(src);
        assertTrue(ok);
        (, int24 tick, uint128 l) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        assertEq(cap, PoolDepth.moveCost(tick, l, true) * SHARE / BPS);
        assertApproxEqRel(cap, 99_500e6, 0.01e18);

        // Liquidity pulled: the cap falls with the 30-minute mean, fully after 30 minutes.
        p.setLiquidity(1e18);
        _hold(15 minutes);
        (, uint256 half) = a.openInterestCap(src);
        assertLt(half, cap);
        _hold(15 minutes);
        (, uint256 low) = a.openInterestCap(src);
        assertApproxEqRel(low, 4975e6, 0.01e18);
    }

    function test_OpenInterestCapUnreadable() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        p.setObserveFails(true);
        (bool ok, uint256 cap) = a.openInterestCap(a.source());
        assertFalse(ok);
        assertEq(cap, 0);
    }

    // ---------------------------------------------------------- depth records

    /// The spaced tick (spacing 60) at or below ONE_DOLLAR.
    int24 internal constant SPACED_BELOW = -276_360;

    function _flatCost(MockLaunchPool p) internal view returns (uint256) {
        (, int24 tick, uint128 l) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        return PoolDepth.moveCost(tick, l, true);
    }

    function test_RecordsDepthAtConstruction() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        assertEq(a.recordedMoveCost(), _flatCost(p));
        assertEq(a.DEPTH_BUCKET(), 5 minutes);
        assertEq(a.DEPTH_BUCKETS(), 7);
    }

    /// Liquidity pulled from below the price, leaving it one-sided: the next update() call, by
    /// anyone, takes the cap to zero.
    function test_OneSidedPoolCutsCapAtNextUpdate() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        bytes32 src = a.source();
        (, uint256 before) = a.openInterestCap(src);
        assertGt(before, 0);

        p.setTickNet(SPACED_BELOW, int128(2e19));
        vm.prank(makeAddr("anyone"));
        a.update();
        assertEq(a.recordedMoveCost(), 0);
        (bool ok, uint256 cap) = a.openInterestCap(src);
        assertTrue(ok);
        assertEq(cap, 0);
    }

    /// The missing side added back for one call cannot lift a low record: the lowest record of
    /// the last 30 to 35 minutes holds until the pool has been two-sided that long.
    function test_DepthAddedForOneCallCannotRaiseCap() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        bytes32 src = a.source();
        (, uint256 full) = a.openInterestCap(src);

        p.setTickNet(SPACED_BELOW, int128(2e19));
        a.update();
        // Added back and recorded in the same bucket, then 30 minutes of two-sided records.
        p.setTickNet(SPACED_BELOW, 0);
        a.update();
        for (uint256 i; i < 6; ++i) {
            _hold(5 minutes);
            a.update();
            (, uint256 cap) = a.openInterestCap(src);
            assertEq(cap, 0, "a low record within the window still counts");
        }
        // Once the low record's bucket leaves the window, the cap is back.
        _hold(5 minutes);
        a.update();
        (, uint256 after_) = a.openInterestCap(src);
        assertEq(after_, full);
    }

    /// With no record in the window, the most recent one counts, however old.
    function test_NoRecentRecordUsesTheLatest() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        uint256 first = a.recordedMoveCost();
        p.setTickNet(SPACED_BELOW, int128(1e19)); // half the liquidity below
        _hold(10 minutes);
        a.update();
        uint256 half = a.recordedMoveCost();
        assertLt(half, first);
        _hold(3 hours);
        assertEq(a.recordedMoveCost(), half);
    }

    function test_UnreadableTickTableRecordsZero() public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        p.setTicksFail(true);
        p.setTickNet(SPACED_BELOW, 1);
        a.update();
        (, uint256 cap) = a.openInterestCap(a.source());
        assertEq(cap, 0);
    }

    /// For any sequence of records, the reported depth is the lowest record whose bucket is
    /// one of the last seven, or the latest record when none is.
    function testFuzz_RecordedDepthIsTheWindowMinimum(
        uint128[6] memory thinned,
        uint32[6] memory gaps
    ) public {
        (MockLaunchPool p, PoolTwapAdapter a) = _launchPool(2e19);
        uint256[7] memory costs;
        uint256[7] memory buckets;
        costs[0] = a.recordedMoveCost();
        buckets[0] = block.timestamp / 5 minutes;
        for (uint256 i; i < 6; ++i) {
            _hold(bound(gaps[i], 0, 20 minutes));
            uint128 removed = uint128(bound(thinned[i], 0, 2e19));
            p.setTickNet(SPACED_BELOW, int128(removed));
            a.update();
            costs[i + 1] = _flatCostAfter(p, removed);
            buckets[i + 1] = block.timestamp / 5 minutes;
        }

        uint256 current = block.timestamp / 5 minutes;
        uint256 low = type(uint256).max;
        for (uint256 i; i < 7; ++i) {
            // A later record in the same slot replaces an older bucket's record.
            bool replaced;
            for (uint256 j = i + 1; j < 7; ++j) {
                if (buckets[j] % 7 == buckets[i] % 7 && buckets[j] != buckets[i]) replaced = true;
            }
            if (!replaced && current - buckets[i] < 7 && costs[i] < low) low = costs[i];
        }
        if (low == type(uint256).max) low = costs[6];
        assertEq(a.recordedMoveCost(), low);
    }

    /// The cost at the in-range liquidity less `removed` below the price.
    function _flatCostAfter(MockLaunchPool p, uint128 removed) internal view returns (uint256) {
        (, int24 tick, uint128 l) = PoolDepth.read(IUniswapV3PoolOracle(address(p)), 30 minutes);
        return PoolDepth.moveCost(tick, l > removed ? l - removed : 0, true);
    }

    function testFuzz_ForeignSourceAlwaysReverts(bytes32 foreign) public {
        vm.assume(foreign != source);
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.markPrice(foreign);
        vm.expectRevert(
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, source, foreign)
        );
        adapter.openInterestCap(foreign);
    }
}
