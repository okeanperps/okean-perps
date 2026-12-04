// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test, stdStorage, StdStorage} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {CappedPriceAdapter} from "../../src/pricing/CappedPriceAdapter.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {PoolBand} from "../../src/pricing/PoolBand.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {PricingConstants} from "../../src/pricing/PricingConstants.sol";
import {IUniswapV3PoolOracle} from "../../src/pricing/interfaces/IUniswapV3PoolOracle.sol";
import {IUniswapV3PoolTicks} from "../../src/pricing/interfaces/IUniswapV3PoolTicks.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";
import {MockReentrantToken} from "../mocks/MockReentrantToken.sol";
import {MarketFactoryTestBase} from "../factory/MarketFactory.t.sol";
import {PerpMarketTestBase} from "../market/PerpMarket.t.sol";

/// @notice Attacks on markets launched by the factory and priced by their pool. Each test
///         plays the attacker's best line and checks the attack fails or does not pay.
contract PoolAttackTest is MarketFactoryTestBase {
    uint256 internal constant BPS = 10_000;
    /// 1.0001^4055 = 1.5: a 50% move of the token's price.
    int24 internal constant FIFTY_PERCENT = 4055;
    /// 1.0001^-46_054 = 0.01: a 99% fall.
    int24 internal constant NINETY_NINE_PERCENT = 46_054;

    MarketTiers.Tier internal constant STANDARD = MarketTiers.Tier.Standard;
    MarketTiers.Tier internal constant GUARDED = MarketTiers.Tier.Guarded;

    address internal attacker = makeAddr("attacker");
    address internal lp = makeAddr("lp");
    address internal keeper = makeAddr("keeper");
    address internal stranger = makeAddr("stranger");

    function _fundAndApprove(PerpMarket m, address who, uint256 amount) internal {
        deal(address(usdc), who, usdc.balanceOf(who) + amount);
        vm.prank(who);
        usdc.approve(address(m), type(uint256).max);
    }

    function _lpInto(PerpMarket m, address who, uint256 amount) internal {
        _fundAndApprove(m, who, amount);
        vm.prank(who);
        m.depositLiquidity(amount);
    }

    function _openNotional(PerpMarket m, address who, uint256 deposit, int256 sign, uint256 n)
        internal
        returns (int256 size)
    {
        _fundAndApprove(m, who, deposit);
        vm.prank(who);
        m.depositMargin(deposit);
        (uint256 mark,) = m.adapter().markPrice(m.source());
        size = sign * int256(Math.mulDiv(n, 1e30, mark));
        vm.prank(who);
        m.trade(size, sign > 0 ? type(uint256).max : 0);
    }

    function _closeAll(PerpMarket m, address who)
        internal
        returns (IPerpMarket.TradeResult memory r)
    {
        (int256 size,,) = m.positions(who);
        if (size == 0) return r;
        vm.prank(who);
        r = m.close(size > 0 ? 0 : type(uint256).max);
    }

    /// One accepted update: 30 seconds on, then the adapter reads the pool.
    function _step(PoolTwapAdapter a) internal {
        vm.warp(vm.getBlockTimestamp() + PricingConstants.POOL_MIN_UPDATE_INTERVAL);
        a.update();
    }

    function _size(PerpMarket m, address who) internal view returns (int256 size) {
        (size,,) = m.positions(who);
    }

    /// USDC held by the market equals every balance it records.
    function _assertLedger(PerpMarket m, address[] memory traders) internal view {
        uint256 sum = m.creatorStake() + m.lpAssets() + m.insurance() + m.treasuryOwed()
            + m.creatorFeesOwed();
        for (uint256 i; i < traders.length; ++i) {
            sum += m.margin(traders[i]);
        }
        assertEq(usdc.balanceOf(address(m)), sum, "ledger");
    }

    // ------------------------------------------------------ thin-pool price push

    /// The attacker opens long near the open-interest cap and pushes the pool's price up 50%,
    /// first for one block, then for a full 30 minutes. A one-block push barely moves the
    /// mark; a sustained one moves it at most the move cap per accepted update, and the
    /// attacker's profit is bounded by its notional times the mark's move. Spot is never read:
    /// the pool's slot0 and liquidity revert.
    function test_ThinPoolPushIsCappedAndBounded() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        _lpInto(m, lp, 400_000e6);
        uint256 cap = m.maxOpenInterest();
        uint256 notional = cap * 9 / 10;
        _openNotional(m, attacker, 30_000e6, 1, notional);
        (, uint256 entry,) = m.positions(attacker);
        uint256 mark0 = a.lastPrice();

        // One block at +50%, then back.
        vm.warp(vm.getBlockTimestamp() + 30);
        pool.setTick(ONE_USDC_TICK + FIFTY_PERCENT);
        vm.warp(vm.getBlockTimestamp() + 1);
        assertTrue(a.update());
        pool.setTick(ONE_USDC_TICK);
        uint256 mark1 = a.lastPrice();
        assertLt((mark1 - mark0) * BPS, mark0 * 10, "one block moved the mark 0.1% or more");

        // Held for 30 minutes: every accepted step within the 2% cap.
        pool.setTick(ONE_USDC_TICK + FIFTY_PERCENT);
        uint256 prev = a.lastPrice();
        for (uint256 i; i < 60; ++i) {
            _step(a);
            uint256 next = a.lastPrice();
            assertLe(next - prev, prev * a.moveCapBps() / BPS, "step above the cap");
            prev = next;
        }
        IPerpMarket.TradeResult memory r = _closeAll(m, attacker);
        assertGt(r.realizedPnl, 0);
        assertLe(uint256(r.realizedPnl), Math.mulDiv(notional, prev - entry, entry) + 1);
        assertLe(notional, cap);
        // Per 2% of mark move the attacker earns at most cap x 2%, which is 1% of the USDC the
        // pool needs to move 2%: the push costs more than the market can pay for it.
        (uint256 cost,) = factory.preview(address(pool), STANDARD);
        assertLe(cap * 200 / BPS, cost / 100 + 1);
    }

    // ---------------------------------------------------------- zero breaker

    function test_NoPathToAZeroOrTinyMoveCap() public {
        // Out-of-range tier in raw calldata.
        _register(pool);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        vm.prank(creator);
        (bool ok,) = address(factory)
            .call(
                abi.encodeWithSelector(
                    MarketFactory.createMarket.selector, address(pool), uint256(2), 10_000e6
                )
            );
        assertFalse(ok);
        assertEq(factory.marketCount(), 0);

        // Adapter constructor below the minimum.
        uint256[3] memory bad = [uint256(0), 1, 49];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(
                abi.encodeWithSelector(CappedPriceAdapter.MoveCapOutOfRange.selector, bad[i])
            );
            new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(usdc), bad[i], 5000);
        }

        // Every tier launches at least the minimum.
        (, PoolTwapAdapter a) = _create(pool, STANDARD, _min(STANDARD));
        assertGe(a.moveCapBps(), 50);
        MockLaunchPool p2 =
            _newPool(address(new MockERC20Decimals("B", "B", 18)), true, ONE_USDC_TICK, DEEP);
        (, PoolTwapAdapter a2) = _launch(p2, GUARDED, _min(GUARDED));
        assertGe(a2.moveCapBps(), 50);
    }

    // ------------------------------------------------------ foreign price source

    function testFuzz_ForeignSourceNeverRead(bytes32 foreign) public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        vm.assume(foreign != m.source());
        bytes memory err =
            abi.encodeWithSelector(IPriceAdapter.SourceMismatch.selector, m.source(), foreign);
        vm.expectRevert(err);
        a.markPrice(foreign);
        vm.expectRevert(err);
        a.entryReference(foreign);
        vm.expectRevert(err);
        a.markWithinEntryBand(foreign);
        vm.expectRevert(err);
        a.checkEntry(foreign, 1e18);
        vm.expectRevert(err);
        a.openInterestCap(foreign);
        vm.expectRevert(err);
        a.entryTwap(foreign);
    }

    function test_ImitationPoolAndRogueMarketNeverListed() public {
        (PerpMarket m,) = _launch(pool, STANDARD, _min(STANDARD));
        // Same tokens and fee, claims the DEX factory, but the DEX never deployed it.
        MockLaunchPool fake = new MockLaunchPool(
            address(token), address(usdc), address(dex), FEE, ONE_USDC_TICK, DEEP
        );
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotGenuinePool.selector, fake));
        factory.registerPool(address(fake), 0);

        // A market deployed outside the factory, on the same pool.
        PoolTwapAdapter rogueAdapter =
            new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(usdc), 50, 10_000);
        PerpMarket rogue = new PerpMarket(
            IERC20(address(usdc)),
            IPriceAdapter(address(rogueAdapter)),
            STANDARD,
            1e30,
            attacker,
            attacker
        );
        assertEq(factory.info(address(rogue)).pool, address(0));
        assertEq(factory.marketOf(address(pool)), address(m));
        for (uint256 i; i < factory.marketCount(); ++i) {
            assertTrue(factory.marketAt(i) != address(rogue));
        }
    }

    // ------------------------------------------------------- token crash

    /// The token falls 99% over capped updates and its contract reverts on every call after
    /// launch. Nothing calls the token; margins, vault and insurance stay balanced; losses
    /// stop at each margin; the stake takes vault losses before liquidity.
    function test_TokenCrashAndBrokenTokenContract() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        _lpInto(m, lp, 100_000e6);
        address[] memory traders = new address[](3);
        traders[0] = makeAddr("lever-long");
        traders[1] = makeAddr("short");
        traders[2] = makeAddr("one-x-long");
        _openNotional(m, traders[0], 5000e6, 1, 20_000e6);
        _openNotional(m, traders[1], 5000e6, -1, 20_000e6);
        _openNotional(m, traders[2], 10_500e6, 1, 10_000e6);
        uint256 lp0 = m.lpAssets();

        vm.etch(address(token), hex"fe");
        pool.setTick(ONE_USDC_TICK - NINETY_NINE_PERCENT);
        uint256 start = a.lastPrice();
        for (uint256 i; i < 400 && a.lastPrice() * 100 > start * 101; ++i) {
            uint256 before = a.lastPrice();
            _step(a);
            assertLe(before - a.lastPrice(), before * a.moveCapBps() / BPS);
            for (uint256 j; j < traders.length; ++j) {
                if (m.isLiquidatable(traders[j])) {
                    vm.prank(keeper);
                    m.liquidate(traders[j]);
                }
            }
            _assertStakeFirst(m, lp0);
            _assertLedger(m, _with(traders, keeper));
        }
        assertLe(a.lastPrice() * 100, start * 101, "price did not reach -99%");
        for (uint256 j; j < traders.length; ++j) {
            _closeAll(m, traders[j]);
            _assertStakeFirst(m, lp0);
            uint256 all = m.margin(traders[j]);
            if (all > 0) {
                vm.prank(traders[j]);
                m.withdrawMargin(all);
            }
        }
        _assertLedger(m, _with(traders, keeper));
        assertEq(m.longSize() + m.shortSize(), 0);
    }

    /// Liquidity has lost only if the stake is gone; once liquidity is empty too, new vault
    /// income goes to the stake.
    function _assertStakeFirst(PerpMarket m, uint256 lp0) internal view {
        if (m.lpAssets() < lp0 && m.lpAssets() > 0) {
            assertEq(m.creatorStake(), 0, "liquidity lost before stake");
        }
    }

    function _with(address[] memory list, address extra)
        internal
        pure
        returns (address[] memory r)
    {
        r = new address[](list.length + 1);
        for (uint256 i; i < list.length; ++i) {
            r[i] = list[i];
        }
        r[list.length] = extra;
    }

    // --------------------------------------------------- keeper dependency

    /// The pool falls 20% and cannot be read for three days, and no keeper runs: the price is
    /// stale, then paused (any call refreshes a readable pool, so a pause needs an unreadable
    /// one). Close and withdrawal of free margin work throughout; funding settles on touch;
    /// liquidations wait while paused and anyone can run them once the pool answers again.
    function test_NoKeeperForDays() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        _lpInto(m, lp, 100_000e6);
        address alice = makeAddr("alice");
        address bob = makeAddr("bob");
        _openNotional(m, alice, 1300e6, 1, 6000e6);
        _openNotional(m, bob, 2000e6, -1, 5000e6);

        pool.setTick(ONE_USDC_TICK - 2231);
        pool.setObserveFails(true);
        vm.warp(vm.getBlockTimestamp() + 11 minutes);
        assertEq(uint256(a.status()), uint256(PriceStatus.CloseOnly));
        vm.warp(vm.getBlockTimestamp() + 3 days);
        assertEq(uint256(a.status()), uint256(PriceStatus.Paused));

        // Paused: liquidations wait.
        assertFalse(m.isLiquidatable(alice));
        vm.prank(keeper);
        vm.expectRevert(IPerpMarket.LiquidationsPaused.selector);
        m.liquidate(alice);
        // Funding settles on touch, by anyone.
        int256 owed = m.pendingFunding(alice);
        assertGt(owed, 0);
        uint256 before = m.margin(alice);
        vm.prank(stranger);
        m.settleFunding(alice);
        assertEq(m.margin(alice), before - uint256(owed));
        // Free margin can leave, and a close works with its profit clamped.
        uint256 free = m.withdrawable(alice);
        assertGt(free, 0);
        vm.prank(alice);
        m.withdrawMargin(free);
        IPerpMarket.TradeResult memory r = _closeAll(m, bob);
        assertEq(r.realizedPnl, 0);
        assertEq(_size(m, bob), 0);

        // The pool answers again: anyone brings the price back, then anyone can liquidate.
        pool.setObserveFails(false);
        vm.prank(stranger);
        assertTrue(a.update());
        assertEq(uint256(a.status()), uint256(PriceStatus.Live));
        bool liquidated;
        for (uint256 i; i < 40 && !liquidated; ++i) {
            if (m.isLiquidatable(alice)) {
                vm.prank(stranger);
                m.liquidate(alice);
                liquidated = true;
            } else {
                _step(a);
            }
        }
        assertTrue(liquidated, "never liquidatable after the price came back");
    }

    // ----------------------------------------------------- pool liquidity games

    /// Liquidity added just before registration, or just before launch, does not lift the
    /// cap more than 1%.
    function test_FlashLiquidityDoesNotLiftTheCap() public {
        MockLaunchPool honest = pool;
        MockLaunchPool flashed =
            _newPool(address(new MockERC20Decimals("F", "F", 18)), true, ONE_USDC_TICK, DEEP);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        flashed.setLiquidity(DEEP * 1000);
        vm.warp(vm.getBlockTimestamp() + 1);
        _register(honest);
        _register(flashed);
        vm.warp(vm.getBlockTimestamp() + 1);
        flashed.setLiquidity(DEEP);
        vm.warp(vm.getBlockTimestamp() + 7 days);

        (, uint256 capHonest) = factory.preview(address(honest), STANDARD);
        (, uint256 capFlashed) = factory.preview(address(flashed), STANDARD);
        assertLe(capFlashed, capHonest * 101 / 100, "flash before registration lifted the cap");

        // A thousand times the liquidity, one second before launch.
        honest.setLiquidity(DEEP * 1000);
        vm.warp(vm.getBlockTimestamp() + 1);
        (, uint256 capLate) = factory.preview(address(honest), STANDARD);
        assertLe(capLate, capHonest * 101 / 100, "flash before launch lifted the cap");
    }

    /// Liquidity pulled right after launch lowers the live cap within 30 minutes: opens stop,
    /// closes still work.
    function test_PulledLiquidityLowersLiveCap() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        _lpInto(m, lp, 100_000e6);
        uint256 cap = m.openInterestCap();
        _openNotional(m, attacker, 5000e6, 1, cap / 10);
        pool.setLiquidity(DEEP / 100);
        for (uint256 i; i < 60; ++i) {
            _step(a);
        }
        assertLe(m.openInterestCap(), cap / 100 + cap / 10_000);
        _fundAndApprove(m, stranger, 1000e6);
        vm.prank(stranger);
        m.depositMargin(1000e6);
        vm.prank(stranger);
        vm.expectPartialRevert(IPerpMarket.OpenInterestCapExceeded.selector);
        m.trade(100e18, type(uint256).max);
        _closeAll(m, attacker);
        assertEq(_size(m, attacker), 0);
    }

    /// The spaced tick (spacing 60) at or below ONE_USDC_TICK, and the one just above.
    int24 internal constant SPACED_BELOW = -276_360;
    int24 internal constant SPACED_ABOVE = -276_300;

    /// A pool deep on one side of its price and empty on the other can be pushed through the
    /// empty side for nothing. It cannot launch on any tier, whichever side is empty.
    function test_OneSidedPoolCannotLaunch() public {
        for (uint256 i; i < 4; ++i) {
            MockLaunchPool p =
                _newPool(address(new MockERC20Decimals("S", "S", 18)), true, ONE_USDC_TICK, DEEP);
            if (i % 2 == 0) p.setTickNet(SPACED_BELOW, int128(DEEP));
            else p.setTickNet(SPACED_ABOVE, -int128(DEEP));
            MarketTiers.Tier tier = i < 2 ? GUARDED : STANDARD;
            _register(p);
            vm.warp(vm.getBlockTimestamp() + MarketTiers.params(tier).minPoolAge);
            vm.expectRevert(
                abi.encodeWithSelector(
                    IMarketFactory.InsufficientDepth.selector,
                    0,
                    MarketTiers.params(tier).minMoveCost
                )
            );
            _tryCreate(p, tier);
        }
    }

    /// Dust positions cannot make the depth unreadable. On a 1-spacing pool (the 0.01% fee
    /// tier) anyone could mint more boundaries within 2% than the depth read takes, so such a
    /// pool is refused. On a 10-spacing pool every spaced tick in the band holding a boundary
    /// stays within the read, at every alignment of the price, and the pool still launches.
    function test_DustBoundariesCannotBlockDepth() public {
        MockLaunchPool narrow =
            _newPool(address(new MockERC20Decimals("N", "N", 18)), true, ONE_USDC_TICK, DEEP);
        narrow.setTickSpacing(1);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.TickSpacingTooNarrow.selector, 1));
        factory.registerPool(address(narrow), 0);

        int24 s = PoolBand.MIN_TICK_SPACING;
        for (int24 k; k < s; ++k) {
            int24 tick = ONE_USDC_TICK + k;
            MockLaunchPool p =
                _newPool(address(new MockERC20Decimals("D", "D", 18)), true, tick, DEEP);
            p.setTickSpacing(s);
            // A dust position boundary on every spaced tick from beyond 2% below to beyond 2%
            // above: each crossing thins the side it is on by one.
            uint256 inBand;
            for (
                int24 t = ((tick - 2 * PoolDepth.MOVE_TICKS) / s) * s;
                t <= tick + 2 * PoolDepth.MOVE_TICKS;
                t += s
            ) {
                p.setTickNet(t, t <= tick ? int128(1) : -1);
                if (t > tick - PoolDepth.MOVE_TICKS && t <= tick + PoolDepth.MOVE_TICKS) ++inBand;
            }
            assertLe(inBand, PoolBand.MAX_BAND_TICKS);
            (bool ok, uint128 band) =
                PoolBand.bandLiquidity(IUniswapV3PoolTicks(address(p)), tick, DEEP);
            assertTrue(ok);
            assertGe(band, DEEP - inBand);

            _register(p);
            vm.warp(vm.getBlockTimestamp() + 1 days);
            (uint256 cost,) = factory.preview(address(p), GUARDED);
            assertGe(cost, MarketTiers.params(GUARDED).minMoveCost);
            _create(p, GUARDED, _min(GUARDED));
        }
    }

    /// The missing side added only for the launch transaction gets the market launched, but
    /// the first trade records the pool as it really is: opens stop at once.
    function test_SideAddedForLaunchOnlyBlocksOpensAtFirstTrade() public {
        pool.setTickNet(SPACED_BELOW, int128(DEEP)); // nothing below the price
        _register(pool);
        vm.warp(vm.getBlockTimestamp() + 7 days);

        // In the launch transaction: the side added, the market created, the side removed.
        pool.setTickNet(SPACED_BELOW, 0);
        (PerpMarket m, PoolTwapAdapter a) = _create(pool, STANDARD, _min(STANDARD));
        pool.setTickNet(SPACED_BELOW, int128(DEEP));
        _lpInto(m, lp, 100_000e6);

        // The trade records the pool within its own transaction, so it reverts even though
        // nobody else has called the adapter since the launch.
        _fundAndApprove(m, attacker, 10_000e6);
        vm.prank(attacker);
        m.depositMargin(10_000e6);
        vm.warp(vm.getBlockTimestamp() + PricingConstants.POOL_MIN_UPDATE_INTERVAL);
        vm.prank(attacker);
        vm.expectPartialRevert(IPerpMarket.OpenInterestCapExceeded.selector);
        m.trade(-100e18, 0);

        // Any update() call keeps the record: the cap then reads zero for everyone.
        vm.prank(stranger);
        a.update();
        assertEq(m.openInterestCap(), 0);
    }

    /// Liquidity pulled from one side after launch: the next market call, by anyone, records
    /// it, so opens stop while closes still work.
    function test_PoolTurnedOneSidedAfterLaunchStopsOpens() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        _lpInto(m, lp, 100_000e6);
        uint256 cap = m.openInterestCap();
        _openNotional(m, attacker, 5000e6, -1, cap / 10);

        pool.setTickNet(SPACED_BELOW, int128(DEEP));
        _step(a);
        assertEq(m.openInterestCap(), 0);
        _fundAndApprove(m, stranger, 1000e6);
        vm.prank(stranger);
        m.depositMargin(1000e6);
        vm.prank(stranger);
        vm.expectPartialRevert(IPerpMarket.OpenInterestCapExceeded.selector);
        m.trade(-100e18, 0);

        _closeAll(m, attacker);
        assertEq(_size(m, attacker), 0);
    }

    /// A pool cannot be held by an empty market: launching needs the tier's minimum stake, an
    /// active market is never replaced, and a market whose creator took the stake back is.
    function test_PoolSquatting() public {
        _register(pool);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        deal(address(usdc), attacker, 100_000e6);
        vm.prank(attacker);
        usdc.approve(address(factory), type(uint256).max);
        vm.prank(attacker);
        vm.expectPartialRevert(IMarketFactory.StakeBelowMinimum.selector);
        factory.createMarket(address(pool), STANDARD, _min(STANDARD) - 1);

        vm.prank(attacker);
        (address squat,) = factory.createMarket(address(pool), STANDARD, _min(STANDARD));
        vm.expectPartialRevert(IMarketFactory.MarketExists.selector);
        _tryCreate(pool, STANDARD);

        vm.prank(attacker);
        PerpMarket(squat).requestStakeWithdrawal(_min(STANDARD));
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        vm.prank(attacker);
        PerpMarket(squat).withdrawCreatorStake();
        assertTrue(factory.isInactive(squat));
        (PerpMarket replacement,) = _create(pool, STANDARD, _min(STANDARD));
        assertEq(factory.marketOf(address(pool)), address(replacement));
    }

    /// A token whose decimals() calls back into the factory cannot re-enter it.
    function test_TokenReenteringFactoryReverts() public {
        MockReentrantToken bad = new MockReentrantToken();
        MockLaunchPool p = _newPool(address(bad), true, ONE_USDC_TICK, DEEP);
        bytes memory reentered =
            abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);

        bad.arm(address(factory), abi.encodeCall(factory.registerPool, (address(p), 0)));
        vm.expectRevert(reentered);
        factory.registerPool(address(p), 0);

        bad.arm(address(0), "");
        _register(p);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        bad.arm(
            address(factory),
            abi.encodeCall(factory.createMarket, (address(p), STANDARD, _min(STANDARD)))
        );
        vm.expectRevert(reentered);
        _tryCreate(p, STANDARD);
    }

    // ------------------------------------------------------- HyperCore tier

    /// The factory launches pool-priced markets only, and every one has a finite depth cap.
    /// A HyperCore adapter reports no depth limit, so a HyperCore launch path must not exist
    /// until it has one: adding a launch function breaks SurfaceTest.
    function test_EveryLaunchedMarketHasADepthCap() public {
        (PerpMarket m, PoolTwapAdapter a) = _launch(pool, STANDARD, _min(STANDARD));
        assertEq(a.pool(), address(pool));
        (bool ok, uint256 live) = a.openInterestCap(m.source());
        assertTrue(ok);
        assertLt(live, type(uint256).max);
        assertLe(m.openInterestCap(), m.maxOpenInterest());
    }
}

/// @notice Attacks on one market's trading and vault, with prices set directly.
contract MarketAttackTest is PerpMarketTestBase {
    using stdStorage for StdStorage;

    uint256 internal constant BPS = 10_000;
    address internal keeper = makeAddr("keeper");

    function _assertLedger(address[] memory accounts) internal view {
        uint256 sum = market.creatorStake() + market.lpAssets() + market.insurance()
            + market.treasuryOwed() + market.creatorFeesOwed();
        for (uint256 i; i < accounts.length; ++i) {
            sum += market.margin(accounts[i]);
        }
        assertEq(usdc.balanceOf(address(market)), sum, "ledger");
    }

    /// Adds `amount` to insurance, with the USDC behind it.
    function _seedInsurance(uint256 amount) internal {
        uint256 ins = market.insurance();
        stdstore.target(address(market)).sig("insurance()").checked_write(ins + amount);
        deal(address(usdc), address(market), usdc.balanceOf(address(market)) + amount);
    }

    function _stepPrice(uint256 price) internal {
        vm.warp(vm.getBlockTimestamp() + 30);
        adapter.setPrice(price);
    }

    // -------------------------------------------------------------- self-trades

    function test_OneAccountCannotSitOnTwoSides() public {
        _buy(market, alice, 10e18);
        _fund(market, alice, 1000e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, alice));
        market.depositLiquidity(1000e6);

        _fund(market, backer, 1000e6);
        vm.prank(backer);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, backer));
        market.depositMargin(1000e6);
        vm.prank(backer);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, backer));
        market.trade(1e18, type(uint256).max);

        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, creator));
        market.trade(1e18, type(uint256).max);
    }

    /// Two wallets of one owner, long and short at full leverage, keep the pair hedged as the
    /// price falls 2% per update. With a keeper liquidating the long at maintenance, the pair
    /// loses money.
    function test_HedgedPairLosesWithAKeeper() public {
        address a = makeAddr("pair-long");
        address b = makeAddr("pair-short");
        _deposit(market, a, 2500e6);
        _deposit(market, b, 2500e6);
        _buy(market, a, 100e18);
        _sell(market, b, 100e18);
        uint256 price = 100e18;
        while (_size(market, a) != 0 && price > 1e18) {
            price = price * 98 / 100;
            _stepPrice(price);
            if (market.isLiquidatable(a)) {
                vm.prank(keeper);
                IPerpMarket.LiquidationResult memory r = market.liquidate(a);
                _buy(market, b, uint256(r.sizeClosed));
            }
        }
        if (_size(market, b) != 0) _close(market, b);
        assertEq(_size(market, a), 0);
        assertLt(market.margin(a) + market.margin(b), 5000e6, "the pair made money");
    }

    /// The same pair with nobody liquidating until the long is under water: the owner
    /// liquidates it from a third wallet for the underwater bounty. Measures what the owner
    /// takes per pair: the long's bad debt plus the bounty, less fees, from insurance and the
    /// vault. The bounty is the fee that was due on the dust position, about 0.09 USDC, not
    /// 5 USDC, so the pair cannot farm insurance.
    function test_UnderwaterBountyDrainPerPair() public {
        _seedInsurance(10_000e6);
        uint256 pairs = 20;
        uint256 deposits;
        address[] memory accounts = new address[](pairs * 2 + 4);
        for (uint256 i; i < pairs; ++i) {
            address a = makeAddr(string.concat("long", vm.toString(i)));
            address b = makeAddr(string.concat("short", vm.toString(i)));
            accounts[2 * i] = a;
            accounts[2 * i + 1] = b;
            // Smallest position at full leverage: 12 USDC of notional on 2.5 USDC of margin.
            _deposit(market, a, 2.5e6);
            _deposit(market, b, 2.5e6);
            _buy(market, a, 0.12e18);
            _sell(market, b, 0.12e18);
            deposits += 5e6;
        }
        // 2% per update, nobody liquidating, until the longs are under water.
        uint256 price = 100e18;
        for (uint256 s; s < 15; ++s) {
            price = price * 98 / 100;
            _stepPrice(price);
        }
        uint256 bounties;
        uint256 badDebt0 = market.badDebt();
        for (uint256 i; i < pairs; ++i) {
            vm.prank(keeper);
            IPerpMarket.LiquidationResult memory r = market.liquidate(accounts[2 * i]);
            assertEq(r.fee, 0, "long not under water");
            uint256 notional = Math.mulDiv(0.12e18, price, 1e30, Math.Rounding.Ceil);
            assertEq(r.bounty, Math.mulDiv(notional, 100, 10_000, Math.Rounding.Ceil));
            bounties += r.bounty;
            _close(market, accounts[2 * i + 1]);
        }
        uint256 back;
        for (uint256 i; i < pairs * 2; ++i) {
            back += market.margin(accounts[i]);
        }
        uint256 gain = back + bounties - deposits;
        uint256 badDebt = market.badDebt() - badDebt0;
        emit log_named_decimal_uint("owner gain per pair (USDC)", gain / pairs, 6);
        emit log_named_decimal_uint("of which bounty per pair", bounties / pairs, 6);
        emit log_named_decimal_uint("bad debt per pair", badDebt / pairs, 6);
        assertLt(bounties, pairs * 0.1e6);
        // The owner never takes more than the long's bad debt plus the bounty.
        assertLe(gain, badDebt + bounties);
        accounts[pairs * 2] = keeper;
        accounts[pairs * 2 + 1] = alice;
        accounts[pairs * 2 + 2] = bob;
        accounts[pairs * 2 + 3] = carol;
        _assertLedger(accounts);
    }

    // --------------------------------------------------------- vault bleed

    /// The whole book long at the skew cap while the price triples in 2% steps. The haircut
    /// shows before anyone acts, payouts stay within what stake, liquidity and insurance hold,
    /// the stake loses first, and every close and withdrawal works.
    function test_OneSidedVaultBleed() public {
        address[3] memory longs = [alice, bob, carol];
        for (uint256 i; i < 3; ++i) {
            _deposit(market, longs[i], 20_000e6);
            _buy(market, longs[i], 300e18);
        }
        uint256 price = 100e18;
        while (price < 300e18) {
            price = price * 102 / 100;
            _stepPrice(price);
        }
        uint256 ratio = market.haircutRatio();
        assertLt(ratio, 1e18, "no haircut shown");
        uint256 available = market.backing() + market.insurance();
        uint256 income0 = market.vaultIncome();
        uint256 lp0 = market.lpAssets();

        uint256 paid;
        for (uint256 i; i < 3; ++i) {
            IPerpMarket.TradeResult memory r = _close(market, longs[i]);
            paid += r.profitPaid;
            // Fees and funding the closes themselves bring in can pay the next winner.
            available += r.tradingFee + r.skewFee;
            // Once liquidity is empty, new vault income goes to the stake.
            if (market.lpAssets() < lp0 && market.lpAssets() > 0) {
                assertEq(market.creatorStake(), 0, "stake not first");
            }
            uint256 all = market.margin(longs[i]);
            vm.prank(longs[i]);
            market.withdrawMargin(all);
        }
        available += market.vaultIncome() - income0;
        assertLe(paid, available, "paid more than the market held");
        address[] memory accounts = new address[](0);
        _assertLedger(accounts);
    }

    // --------------------------------------------------------- LP sandwiches

    /// Liquidity deposited just before a big trader loss is realized buys in at a value that
    /// already counts the loss; after the 24 h cooldown it takes out no more than it put in
    /// plus its share of fees earned meanwhile.
    function test_LiquiditySandwichAroundALoss() public {
        _buy(market, alice, 150e18);
        adapter.setPrice(90e18);
        address sandwich = makeAddr("sandwich");
        uint256 income0 = market.vaultIncome();
        uint256 shares = _lp(market, sandwich, 100_000e6);
        _close(market, alice);
        vm.prank(sandwich);
        market.requestWithdrawal(shares);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        uint256 feeShare =
            Math.mulDiv(market.vaultIncome() - income0, shares, market.totalShares()) + 1;
        vm.prank(sandwich);
        uint256 out = market.withdrawLiquidity();
        assertLe(out, 100_000e6 + feeShare, "sandwich profited");
    }

    /// Liquidity leaving just before a winner is paid gets no more than staying would.
    function test_LiquidityExitBeforeAWinner() public {
        _buy(market, alice, 150e18);
        adapter.setPrice(110e18);
        uint256 shares = market.sharesOf(backer);
        vm.prank(backer);
        market.requestWithdrawal(shares / 2);

        uint256 snap = vm.snapshotState();
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        vm.prank(backer);
        uint256 early = market.withdrawLiquidity();
        vm.revertToState(snap);

        _close(market, alice);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        vm.prank(backer);
        uint256 stayed = market.withdrawLiquidity();
        assertLe(early, stayed + 1, "leaving early dodged the payout");
    }

    // -------------------------------------------------------- funding spike

    /// After a long idle period, funding accrues at the mark of the call that settles it. A
    /// mark one capped update (2%) higher changes the accrued amount by at most 2% on the
    /// price and 2% on the skew's notional: 4.04%.
    function test_FundingAfterIdleBoundedByOneCappedStep() public {
        _buy(market, alice, 100e18);
        _sell(market, bob, 10e18);
        vm.warp(vm.getBlockTimestamp() + 10 days);
        int256 atOld = market.pendingFunding(alice);
        adapter.setPrice(102e18);
        int256 atNew = market.pendingFunding(alice);
        assertGt(atOld, 0);
        assertGe(atNew, atOld);
        assertLe(uint256(atNew) * BPS, uint256(atOld) * 10_404 + BPS);
    }

    // ---------------------------------------------------------- rounding dust

    /// A thousand smallest round trips and a run of partial closes never profit, and the
    /// market's ledger stays exact.
    function test_RoundingDustNeverPays() public {
        uint256 m = market.margin(alice);
        for (uint256 i; i < 1000; ++i) {
            _buy(market, alice, 0.1e18);
            _sell(market, alice, 0.1e18);
            uint256 next = market.margin(alice);
            assertLt(next, m, "round trip did not cost");
            m = next;
        }
        for (uint256 i; i < 100; ++i) {
            _sell(market, alice, 0.3e18);
            for (uint256 j; j < 3; ++j) {
                _buy(market, alice, 0.1e18);
            }
            uint256 next = market.margin(alice);
            assertLt(next, m, "partial closes did not cost");
            m = next;
        }
        address[] memory accounts = new address[](3);
        accounts[0] = alice;
        accounts[1] = bob;
        accounts[2] = carol;
        _assertLedger(accounts);
    }
}

/// @notice The external surface of every deployed contract, read from the build output: no
///         owner, admin, pause, setter or rescue function exists, and anything added breaks
///         this test until it is listed here.
contract SurfaceTest is Test {
    function _functions(string memory name) internal view returns (string[] memory) {
        string memory path = string.concat(vm.projectRoot(), "/out/", name, ".sol/", name, ".json");
        return vm.parseJsonKeys(vm.readFile(path), ".methodIdentifiers");
    }

    function _assertSurface(string memory name, string[] memory allowed) internal view {
        string[] memory fns = _functions(name);
        assertEq(fns.length, allowed.length, string.concat(name, ": function count changed"));
        for (uint256 i; i < fns.length; ++i) {
            bool found;
            for (uint256 j; j < allowed.length && !found; ++j) {
                found = keccak256(bytes(fns[i])) == keccak256(bytes(allowed[j]));
            }
            assertTrue(found, string.concat(name, ": unlisted function ", fns[i]));
        }
    }

    function test_FactorySurface() public view {
        string[] memory s = new string[](16);
        s[0] = "BPS()";
        s[1] = "HISTORY_WINDOW()";
        s[2] = "createMarket(address,uint8,uint256)";
        s[3] = "dexFactory()";
        s[4] = "info(address)";
        s[5] = "isInactive(address)";
        s[6] = "marketAt(uint256)";
        s[7] = "marketCount()";
        s[8] = "marketDeployer()";
        s[9] = "marketOf(address)";
        s[10] = "preview(address,uint8)";
        s[11] = "registerPool(address,uint16)";
        s[12] = "registration(address)";
        s[13] = "tierParams(uint8)";
        s[14] = "treasury()";
        s[15] = "usdc()";
        _assertSurface("MarketFactory", s);
    }

    function test_DeployerSurface() public view {
        string[] memory s = new string[](3);
        s[0] = "deploy(address,address,uint8,uint256,address,address)";
        s[1] = "factory()";
        s[2] = "seedStake(address,address,uint256)";
        _assertSurface("MarketDeployer", s);
    }

    /// The state-changing functions are the trader's, the backer's, the creator's (the
    /// one-way wind-down among them), the deployer's one-time seed, the two fee claims to
    /// fixed addresses, and closeExpired once the wind-down period has passed.
    function test_MarketSurface() public view {
        string[] memory s = new string[](81);
        string[81] memory names = [
            "BPS()",
            "INSURANCE_TARGET_BPS()",
            "LIQUIDATION_BOUNTY_CAP()",
            "LIQUIDATION_FEE_BPS()",
            "MAX_PRICE()",
            "MAX_SIDE_SIZE()",
            "MIN_POSITION_NOTIONAL()",
            "TRADING_FEE_BPS()",
            "UNDERWATER_BOUNTY()",
            "WITHDRAWAL_COOLDOWN()",
            "WITHDRAWAL_WINDOW()",
            "adapter()",
            "backing()",
            "badDebt()",
            "claimCreatorFees()",
            "claimTreasury()",
            "close(uint256)",
            "closeExpired(address)",
            "closeExpiredOpensAt()",
            "creator()",
            "creatorFeesOwed()",
            "creatorStake()",
            "deployer()",
            "depositCreatorStake(uint256)",
            "depositLiquidity(uint256)",
            "depositMargin(uint256)",
            "equity(address)",
            "freeCapital()",
            "fundingPaidByCrowded()",
            "fundingRate()",
            "fundingToBacking()",
            "fundingToThin()",
            "haircutRatio()",
            "insurance()",
            "insuranceTarget()",
            "isBacker(address)",
            "isLiquidatable(address)",
            "lastFundingTime()",
            "liquidate(address)",
            "liquidationPrice(address)",
            "liquidationPriceFor(int256,uint256,uint256)",
            "liquidationTargetBps()",
            "longFundingIndex()",
            "longSize()",
            "lpAssets()",
            "maintenanceMargin(address)",
            "margin(address)",
            "maxLeverageBps(bool)",
            "maxOpenInterest()",
            "minCreatorStake()",
            "navForDeposit()",
            "navForWithdrawal()",
            "openInterestCap()",
            "pendingFunding(address)",
            "positions(address)",
            "requestStakeWithdrawal(uint256)",
            "requestWithdrawal(uint256)",
            "seedCreatorStake(uint256)",
            "settleFunding(address)",
            "sharesOf(address)",
            "shortFundingIndex()",
            "shortSize()",
            "skewCap()",
            "source()",
            "stakeWithdrawalRequest()",
            "startWindDown()",
            "tier()",
            "totalShares()",
            "trade(int256,uint256)",
            "traderClaims()",
            "treasury()",
            "treasuryOwed()",
            "usdc()",
            "vaultIncome()",
            "vaultPaid()",
            "windDownStartedAt()",
            "withdrawCreatorStake()",
            "withdrawLiquidity()",
            "withdrawMargin(uint256)",
            "withdrawable(address)",
            "withdrawalRequest(address)"
        ];
        for (uint256 i; i < 81; ++i) {
            s[i] = names[i];
        }
        _assertSurface("PerpMarket", s);
    }

    /// The only state-changing function is the permissionless update(), which also records
    /// the depth.
    function test_PoolAdapterSurface() public view {
        string[29] memory names = [
            "BPS()",
            "DEPTH_BUCKET()",
            "DEPTH_BUCKETS()",
            "ENTRY_BAND_BPS()",
            "ENTRY_WINDOW()",
            "MARK_WINDOW()",
            "MAX_MOVE_CAP_BPS()",
            "MIN_MOVE_CAP_BPS()",
            "baseToken()",
            "checkEntry(bytes32,uint256)",
            "entryReference(bytes32)",
            "entryTwap(bytes32)",
            "lastPrice()",
            "lastRawPrice()",
            "lastUpdatedAt()",
            "markPrice(bytes32)",
            "markWithinEntryBand(bytes32)",
            "minUpdateInterval()",
            "moveCapBps()",
            "openInterestCap(bytes32)",
            "openInterestShareBps()",
            "pauseAfter()",
            "pool()",
            "recordedMoveCost()",
            "source()",
            "staleAfter()",
            "status()",
            "update()",
            "usdc()"
        ];
        string[] memory s = new string[](29);
        for (uint256 i; i < 29; ++i) {
            s[i] = names[i];
        }
        _assertSurface("PoolTwapAdapter", s);
    }

    /// The depth library holds one read-only function and no state.
    function test_PoolBandSurface() public view {
        string[] memory s = new string[](1);
        s[0] = "bandLiquidity(IUniswapV3PoolTicks,int24,uint128)";
        _assertSurface("PoolBand", s);
    }
}
