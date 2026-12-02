// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {IPriceAdapter} from "../../src/pricing/IPriceAdapter.sol";
import {PricingConstants} from "../../src/pricing/PricingConstants.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockDexFactory} from "../mocks/MockDexFactory.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

contract MarketFactoryTestBase is Test {
    uint24 internal constant FEE = 3000;
    /// About 1 USDC per token for an 18-decimal token with USDC as token1.
    int24 internal constant ONE_USDC_TICK = -276_324;
    /// Costs about 199,000 USDC to move 2% at that tick.
    uint128 internal constant DEEP = 2e19;

    TestUSDC internal usdc;
    MockERC20Decimals internal token;
    MockDexFactory internal dex;
    MarketDeployer internal deployer;
    MarketFactory internal factory;
    MockLaunchPool internal pool;

    address internal treasury = makeAddr("treasury");
    address internal creator = makeAddr("creator");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        token = new MockERC20Decimals("Token", "TKN", 18);
        dex = new MockDexFactory();
        (deployer, factory) = _deployFactory(address(dex), treasury);
        pool = _newPool(address(token), true, ONE_USDC_TICK, DEEP);
        deal(address(usdc), creator, 1_000_000e6);
        vm.prank(creator);
        usdc.approve(address(factory), type(uint256).max);
    }

    /// The tier's minimum creator stake.
    function _min(MarketTiers.Tier tier) internal pure returns (uint256) {
        return MarketTiers.params(tier).minCreatorStake;
    }

    function _deployFactory(address dex_, address treasury_)
        internal
        returns (MarketDeployer d, MarketFactory f)
    {
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        d = new MarketDeployer(predicted);
        f = new MarketFactory(IERC20(address(usdc)), treasury_, dex_, d);
    }

    /// A pool of `t` against USDC, registered with the DEX factory.
    function _newPool(address t, bool usdcIsToken1, int24 tick, uint128 l)
        internal
        returns (MockLaunchPool p)
    {
        (address t0, address t1) = usdcIsToken1 ? (t, address(usdc)) : (address(usdc), t);
        p = new MockLaunchPool(t0, t1, address(dex), FEE, tick, l);
        dex.setPool(t0, t1, FEE, address(p));
    }

    function _register(MockLaunchPool p) internal {
        factory.registerPool(address(p), 0);
    }

    function _create(MockLaunchPool p, MarketTiers.Tier tier, uint256 stake)
        internal
        returns (PerpMarket market, PoolTwapAdapter adapter)
    {
        deal(address(usdc), creator, usdc.balanceOf(creator) + stake);
        vm.prank(creator);
        (address m, address a) = factory.createMarket(address(p), tier, stake);
        return (PerpMarket(m), PoolTwapAdapter(a));
    }

    /// A launch with the tier's minimum stake whose next call is createMarket itself, for
    /// expected reverts.
    function _tryCreate(MockLaunchPool p, MarketTiers.Tier tier) internal {
        // The creator is funded in setUp: nothing but the prank comes before the call, so an
        // expected revert applies to createMarket itself.
        vm.prank(creator);
        factory.createMarket(address(p), tier, _min(tier));
    }

    function _launch(MockLaunchPool p, MarketTiers.Tier tier, uint256 stake)
        internal
        returns (PerpMarket, PoolTwapAdapter)
    {
        _register(p);
        vm.warp(block.timestamp + MarketTiers.params(tier).minPoolAge);
        return _create(p, tier, stake);
    }

    /// Open-interest cap computed in the test from the pool's own readings: the lower of the
    /// harmonic liquidity since registration and over the last 30 minutes, at the 30-minute
    /// mean tick.
    function _expectedCap(MockLaunchPool p, MarketTiers.Tier tier)
        internal
        view
        returns (uint256 cost, uint256 cap)
    {
        IMarketFactory.Registration memory r = factory.registration(address(p));
        uint32[] memory ago = new uint32[](2);
        ago[0] = 30 minutes;
        (int56[] memory tc, uint160[] memory spl) = p.observe(ago);
        int56 avg = (tc[1] - tc[0]) / 1800;
        if ((tc[1] - tc[0]) < 0 && (tc[1] - tc[0]) % 1800 != 0) --avg;
        uint256 recent = Math.mulDiv(1800, 1 << 128, spl[1] - spl[0]);
        uint160 sinceReg;
        unchecked {
            sinceReg = spl[1] - r.secondsPerLiquidityX128;
        }
        uint256 watched = Math.mulDiv(block.timestamp - r.registeredAt, 1 << 128, sinceReg);
        uint128 l = uint128(Math.min(recent, watched));
        // forge-lint: disable-next-line(unsafe-typecast)
        cost = PoolDepth.moveCost(int24(avg), l, r.usdcIsToken1);
        cap = cost * MarketTiers.params(tier).openInterestShareBps / 10_000;
    }
}

contract MarketFactoryTest is MarketFactoryTestBase {
    // ----------------------------------------------------------- construction

    function test_Settings() public view {
        assertEq(address(factory.usdc()), address(usdc));
        assertEq(factory.treasury(), treasury);
        assertEq(factory.dexFactory(), address(dex));
        assertEq(address(factory.marketDeployer()), address(deployer));
        assertEq(deployer.factory(), address(factory));
        assertEq(factory.marketCount(), 0);
    }

    function test_ConstructorRejectsZeroAndUnboundDeployer() public {
        MarketDeployer d = new MarketDeployer(address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.DeployerNotBound.selector, d));
        new MarketFactory(IERC20(address(usdc)), treasury, address(dex), d);

        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        d = new MarketDeployer(predicted);
        vm.expectRevert(IMarketFactory.ZeroAddress.selector);
        new MarketFactory(IERC20(address(usdc)), address(0), address(dex), d);
        vm.expectRevert(IMarketFactory.ZeroAddress.selector);
        new MarketFactory(IERC20(address(0)), treasury, address(dex), d);
        vm.expectRevert(IMarketFactory.ZeroAddress.selector);
        new MarketFactory(IERC20(address(usdc)), treasury, address(0), d);
        vm.expectRevert(MarketDeployer.ZeroFactory.selector);
        new MarketDeployer(address(0));
    }

    /// Every tier's preset sits inside the circuit-breaker range and has a non-zero share.
    function test_TierLaunchPresets() public pure {
        MarketTiers.Params memory g = MarketTiers.params(MarketTiers.Tier.Guarded);
        assertEq(g.minPoolAge, 24 hours);
        assertEq(g.minMoveCost, 10_000e6);
        assertEq(g.openInterestShareBps, 2500);
        assertEq(g.moveCapBps, 100);
        MarketTiers.Params memory s = MarketTiers.params(MarketTiers.Tier.Standard);
        assertEq(s.minPoolAge, 7 days);
        assertEq(s.minMoveCost, 50_000e6);
        assertEq(s.openInterestShareBps, 5000);
        assertEq(s.moveCapBps, 200);
        for (uint256 i; i < 2; ++i) {
            MarketTiers.Params memory p = MarketTiers.params(MarketTiers.Tier(i));
            assertGe(p.moveCapBps, PricingConstants.MIN_MOVE_CAP_BPS);
            assertLe(p.moveCapBps, PricingConstants.MAX_MOVE_CAP_BPS);
            assertGt(p.openInterestShareBps, 0);
            assertLe(p.openInterestShareBps, 10_000);
        }
    }

    /// The factory reports every tier's presets exactly as markets on that tier use them.
    function test_TierParamsView() public {
        for (uint256 i; i < 2; ++i) {
            MarketTiers.Tier tier = MarketTiers.Tier(i);
            assertEq(abi.encode(factory.tierParams(tier)), abi.encode(MarketTiers.params(tier)));
        }
        (PerpMarket market,) =
            _launch(pool, MarketTiers.Tier.Standard, _min(MarketTiers.Tier.Standard));
        MarketTiers.Params memory p = factory.tierParams(MarketTiers.Tier.Standard);
        assertEq(market.minCreatorStake(), p.minCreatorStake);
        assertEq(market.liquidationTargetBps(), p.liquidationTargetBps);
        assertEq(market.maxLeverageBps(true), p.maxLeverage * 10_000);
    }

    // ----------------------------------------------------------- registration

    function test_RegisterRecordsSnapshot() public {
        vm.expectEmit(true, true, false, true, address(factory));
        emit IMarketFactory.PoolRegistered(address(pool), address(token), block.timestamp);
        factory.registerPool(address(pool), 50);

        IMarketFactory.Registration memory r = factory.registration(address(pool));
        assertEq(r.registeredAt, block.timestamp);
        assertEq(r.token, address(token));
        assertTrue(r.usdcIsToken1);
        uint32[] memory now_ = new uint32[](1);
        (int56[] memory tc, uint160[] memory spl) = pool.observe(now_);
        assertEq(r.tickCumulative, tc[0]);
        assertEq(r.secondsPerLiquidityX128, spl[0]);
        // The caller paid to extend the pool's history.
        assertEq(pool.cardinalityNext(), 50);
    }

    function test_RegisterTwiceReverts() public {
        _register(pool);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.AlreadyRegistered.selector, pool));
        _register(pool);
    }

    // -------------------------------------------------------------- launches

    function test_LaunchStandard() public {
        (PerpMarket market, PoolTwapAdapter adapter) =
            _launch(pool, MarketTiers.Tier.Standard, 5000e6);

        // Adapter pinned to the pool; the market reads that source only.
        assertEq(adapter.pool(), address(pool));
        assertEq(adapter.source(), bytes32(uint256(uint160(address(pool)))));
        assertEq(market.source(), adapter.source());
        assertEq(address(market.adapter()), address(adapter));
        assertEq(adapter.baseToken(), address(token));
        assertEq(adapter.usdc(), address(usdc));
        // Tier presets only.
        assertEq(uint256(market.tier()), uint256(MarketTiers.Tier.Standard));
        assertEq(adapter.moveCapBps(), 200);
        assertEq(adapter.openInterestShareBps(), 5000);
        // Creator, treasury and stake.
        assertEq(market.creator(), creator);
        assertEq(market.treasury(), treasury);
        assertEq(market.creatorStake(), 5000e6);
        assertEq(usdc.balanceOf(address(market)), 5000e6);
        assertEq(usdc.balanceOf(address(deployer)), 0);
        assertEq(usdc.balanceOf(address(factory)), 0);
        // Recorded.
        assertEq(factory.marketOf(address(pool)), address(market));
        assertEq(factory.marketCount(), 1);
        assertEq(factory.marketAt(0), address(market));
        IMarketFactory.MarketInfo memory info = factory.info(address(market));
        assertEq(info.pool, address(pool));
        assertEq(info.token, address(token));
        assertEq(info.adapter, address(adapter));
        assertEq(uint256(info.tier), uint256(MarketTiers.Tier.Standard));
        assertEq(info.creator, creator);
        assertEq(info.maxOpenInterest, market.maxOpenInterest());
        assertEq(info.createdAt, block.timestamp);
    }

    function test_LaunchGuarded() public {
        (PerpMarket market, PoolTwapAdapter adapter) =
            _launch(pool, MarketTiers.Tier.Guarded, 2000e6);
        assertEq(uint256(market.tier()), uint256(MarketTiers.Tier.Guarded));
        assertEq(adapter.moveCapBps(), 100);
        assertEq(adapter.openInterestShareBps(), 2500);
        assertEq(market.creatorStake(), 2000e6);
    }

    function test_EmitsMarketCreated() public {
        _register(pool);
        vm.warp(block.timestamp + 7 days);
        (, uint256 cap) = _expectedCap(pool, MarketTiers.Tier.Standard);
        vm.recordLogs();
        (PerpMarket market, PoolTwapAdapter adapter) =
            _create(pool, MarketTiers.Tier.Standard, 5000e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != IMarketFactory.MarketCreated.selector) continue;
            found = true;
            assertEq(logs[i].topics[1], bytes32(uint256(uint160(address(market)))));
            assertEq(logs[i].topics[2], bytes32(uint256(uint160(address(pool)))));
            assertEq(logs[i].topics[3], bytes32(uint256(uint160(creator))));
            (address a, address t, MarketTiers.Tier tier, uint256 maxOi, uint256 stake) =
                abi.decode(logs[i].data, (address, address, MarketTiers.Tier, uint256, uint256));
            assertEq(a, address(adapter));
            assertEq(t, address(token));
            assertEq(uint256(tier), uint256(MarketTiers.Tier.Standard));
            assertEq(maxOi, cap);
            assertEq(stake, 5000e6);
        }
        assertTrue(found);
    }

    // ------------------------------------------------------ open-interest cap

    function test_MaxOpenInterestFromDepthUsdcToken1() public {
        _register(pool);
        vm.warp(block.timestamp + 7 days);
        (uint256 cost, uint256 cap) = _expectedCap(pool, MarketTiers.Tier.Standard);
        (uint256 previewCost, uint256 previewCap) =
            factory.preview(address(pool), MarketTiers.Tier.Standard);
        (PerpMarket market,) =
            _create(pool, MarketTiers.Tier.Standard, _min(MarketTiers.Tier.Standard));
        assertEq(market.maxOpenInterest(), cap);
        assertEq(previewCost, cost);
        assertEq(previewCap, cap);
        // About 199,000 USDC to move 2%, half of it for Standard.
        assertApproxEqRel(cost, 199_000e6, 0.01e18);
        assertApproxEqRel(cap, 99_500e6, 0.01e18);
    }

    function test_MaxOpenInterestFromDepthUsdcToken0() public {
        MockERC20Decimals t2 = new MockERC20Decimals("Other", "OTH", 18);
        MockLaunchPool p = _newPool(address(t2), false, -ONE_USDC_TICK, DEEP);
        _register(p);
        assertFalse(factory.registration(address(p)).usdcIsToken1);
        vm.warp(block.timestamp + 24 hours);
        (, uint256 cap) = _expectedCap(p, MarketTiers.Tier.Guarded);
        (PerpMarket market,) = _create(p, MarketTiers.Tier.Guarded, _min(MarketTiers.Tier.Guarded));
        assertEq(market.maxOpenInterest(), cap);
        // The same depth on the other side: a quarter of about 199,000 for Guarded.
        assertApproxEqRel(cap, 49_750e6, 0.01e18);
    }

    /// Liquidity that sat in the pool for only the last minutes barely counts.
    function test_LastMinuteLiquidityDoesNotLiftTheCap() public {
        MockLaunchPool p = _newPool(address(token), true, ONE_USDC_TICK, DEEP / 100);
        _register(p);
        vm.warp(block.timestamp + 7 days - 10 minutes);
        p.setLiquidity(DEEP * 100);
        vm.warp(block.timestamp + 10 minutes);
        (uint256 cost,) = _expectedCap(p, MarketTiers.Tier.Standard);
        // The watch-period mean keeps it near the shallow depth: about 2,000, not 199,000.
        assertLt(cost, 4000e6);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.InsufficientDepth.selector, cost, 50_000e6)
        );
        _tryCreate(p, MarketTiers.Tier.Standard);
    }

    /// Liquidity pulled in the last 30 minutes counts at once.
    function test_RecentlyPulledLiquidityLowersTheCap() public {
        _register(pool);
        vm.warp(block.timestamp + 7 days - 30 minutes);
        pool.setLiquidity(DEEP / 2);
        vm.warp(block.timestamp + 30 minutes);
        (, uint256 cap) = _expectedCap(pool, MarketTiers.Tier.Standard);
        (PerpMarket market,) =
            _create(pool, MarketTiers.Tier.Standard, _min(MarketTiers.Tier.Standard));
        assertEq(market.maxOpenInterest(), cap);
        assertApproxEqRel(cap, 49_750e6, 0.01e18);
    }

    // ---------------------------------------------------------------- stake

    /// The tier's minimum stake must be paid in the launch transaction, so an empty market can
    /// never hold a pool.
    function test_StakeBelowMinimumReverts() public {
        _register(pool);
        vm.warp(block.timestamp + 7 days);
        deal(address(usdc), creator, 5000e6);
        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.StakeBelowMinimum.selector, 0, 5000e6)
        );
        factory.createMarket(address(pool), MarketTiers.Tier.Standard, 0);
        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.StakeBelowMinimum.selector, 5000e6 - 1, 5000e6)
        );
        factory.createMarket(address(pool), MarketTiers.Tier.Standard, 5000e6 - 1);
        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.StakeBelowMinimum.selector, 1999e6, 2000e6)
        );
        factory.createMarket(address(pool), MarketTiers.Tier.Guarded, 1999e6);
        assertEq(factory.marketCount(), 0);
        // Exactly the minimum is enough.
        (PerpMarket market,) = _create(pool, MarketTiers.Tier.Standard, 5000e6);
        assertEq(market.creatorStake(), 5000e6);
    }

    function test_SeededStakeBelongsToTheCreator() public {
        (PerpMarket market,) = _launch(pool, MarketTiers.Tier.Standard, 6000e6);
        uint256 before = usdc.balanceOf(creator);
        vm.prank(creator);
        market.requestStakeWithdrawal(1000e6);
        vm.warp(block.timestamp + 24 hours);
        vm.prank(creator);
        market.withdrawCreatorStake();
        assertEq(usdc.balanceOf(creator), before + 1000e6);
        assertEq(market.creatorStake(), 5000e6);
    }

    function test_StakeNeedsApproval() public {
        _register(pool);
        vm.warp(block.timestamp + 7 days);
        deal(address(usdc), creator, 5000e6);
        vm.prank(creator);
        usdc.approve(address(factory), 0);
        vm.prank(creator);
        vm.expectRevert();
        factory.createMarket(address(pool), MarketTiers.Tier.Standard, 5000e6);
    }

    // ------------------------------------------------------------- bad pools

    function test_RejectsPoolFromAnotherFactory() public {
        MockLaunchPool p =
            new MockLaunchPool(address(token), address(usdc), makeAddr("other"), FEE, 0, DEEP);
        dex.setPool(address(token), address(usdc), FEE, address(p));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotGenuinePool.selector, p));
        _register(p);
    }

    /// A contract that claims the right factory but is not the pool the factory knows.
    function test_RejectsImitationPool() public {
        MockLaunchPool fake =
            new MockLaunchPool(address(token), address(usdc), address(dex), FEE, 0, DEEP);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotGenuinePool.selector, fake));
        _register(fake);
    }

    function test_RejectsPoolWithoutUsdc() public {
        MockERC20Decimals t2 = new MockERC20Decimals("Other", "OTH", 18);
        MockLaunchPool p =
            new MockLaunchPool(address(token), address(t2), address(dex), FEE, 0, DEEP);
        dex.setPool(address(token), address(t2), FEE, address(p));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotUsdcPool.selector, p));
        _register(p);
    }

    function test_RejectsUsdcOnBothSides() public {
        MockLaunchPool p =
            new MockLaunchPool(address(usdc), address(usdc), address(dex), FEE, 0, DEEP);
        dex.setPool(address(usdc), address(usdc), FEE, address(p));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotUsdcPool.selector, p));
        _register(p);
    }

    function test_RejectsTokenWithMoreThan18Decimals() public {
        MockERC20Decimals wide = new MockERC20Decimals("Wide", "WIDE", 24);
        MockLaunchPool p = _newPool(address(wide), true, ONE_USDC_TICK, DEEP);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.UnsupportedDecimals.selector, 24));
        _register(p);
    }

    function test_RejectsPoolThatCannotBeObserved() public {
        pool.setObserveFails(true);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.InsufficientHistory.selector, pool));
        _register(pool);
    }

    function test_RejectsUnregisteredPool() public {
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.PoolNotRegistered.selector, pool));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
    }

    function test_RejectsPoolTooYoungForStandard() public {
        _register(pool);
        uint256 readyAt = block.timestamp + 7 days;
        vm.warp(readyAt - 1);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, readyAt));
        _tryCreate(pool, MarketTiers.Tier.Standard);
        vm.warp(readyAt);
        _create(pool, MarketTiers.Tier.Standard, _min(MarketTiers.Tier.Standard));
    }

    function test_RejectsPoolTooYoungForGuarded() public {
        _register(pool);
        uint256 readyAt = block.timestamp + 24 hours;
        vm.warp(readyAt - 1);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, readyAt));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
    }

    function test_RejectsPoolWithShortHistory() public {
        _register(pool);
        vm.warp(block.timestamp + 24 hours);
        pool.setOldest(uint32(block.timestamp - 10 minutes));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.InsufficientHistory.selector, pool));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
    }

    function test_RejectsShallowPool() public {
        // About 9,950 USDC to move 2%: under Guarded's 10,000.
        MockLaunchPool p = _newPool(address(token), true, ONE_USDC_TICK, DEEP / 20);
        _register(p);
        vm.warp(block.timestamp + 24 hours);
        (uint256 cost,) = _expectedCap(p, MarketTiers.Tier.Guarded);
        assertLt(cost, 10_000e6);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketFactory.InsufficientDepth.selector, cost, 10_000e6)
        );
        _tryCreate(p, MarketTiers.Tier.Guarded);
    }

    /// One market per pool, whatever the tier, so two caps never stack on one pool.
    function test_OneMarketPerPool() public {
        (PerpMarket market,) = _launch(pool, MarketTiers.Tier.Guarded, 2000e6);
        vm.warp(block.timestamp + 7 days);
        // Enough stake and no open interest: still active.
        assertFalse(factory.isInactive(address(market)));
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.MarketExists.selector, pool, market));
        _tryCreate(pool, MarketTiers.Tier.Standard);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.MarketExists.selector, pool, market));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
        assertEq(factory.marketCount(), 1);
    }

    function _withdrawAllStake(PerpMarket market) internal {
        uint256 held = market.creatorStake();
        vm.prank(creator);
        market.requestStakeWithdrawal(held);
        vm.warp(block.timestamp + 24 hours);
        vm.prank(creator);
        market.withdrawCreatorStake();
    }

    /// A market whose stake was withdrawn and that has no open interest can be replaced. The
    /// old market stays listed and readable; the event records the replacement.
    function test_InactiveMarketCanBeReplaced() public {
        (PerpMarket old, PoolTwapAdapter oldAdapter) =
            _launch(pool, MarketTiers.Tier.Standard, 5000e6);
        assertFalse(factory.isInactive(address(old)));
        _withdrawAllStake(old);
        assertEq(old.creatorStake(), 0);
        assertTrue(factory.isInactive(address(old)));

        address next = makeAddr("nextCreator");
        deal(address(usdc), next, 2000e6);
        vm.startPrank(next);
        usdc.approve(address(factory), 2000e6);
        vm.recordLogs();
        (address m,) = factory.createMarket(address(pool), MarketTiers.Tier.Guarded, 2000e6);
        vm.stopPrank();

        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool replaced;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != IMarketFactory.MarketReplaced.selector) continue;
            replaced = true;
            assertEq(logs[i].topics[1], bytes32(uint256(uint160(address(pool)))));
            assertEq(logs[i].topics[2], bytes32(uint256(uint160(address(old)))));
            assertEq(logs[i].topics[3], bytes32(uint256(uint160(m))));
        }
        assertTrue(replaced);

        assertEq(factory.marketOf(address(pool)), m);
        assertEq(factory.marketCount(), 2);
        assertEq(factory.marketAt(0), address(old));
        assertEq(factory.marketAt(1), m);
        assertEq(PerpMarket(m).creator(), next);
        assertEq(PerpMarket(m).creatorStake(), 2000e6);
        // The old market is still readable, pinned to the same pool.
        IMarketFactory.MarketInfo memory info = factory.info(address(old));
        assertEq(info.pool, address(pool));
        assertEq(info.adapter, address(oldAdapter));
        assertEq(info.creator, creator);
        assertEq(old.source(), oldAdapter.source());
        assertEq(oldAdapter.pool(), address(pool));

        // The new market is active, so it cannot be replaced in turn.
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.MarketExists.selector, pool, m));
        _tryCreate(pool, MarketTiers.Tier.Standard);
    }

    /// A market with open interest is never replaced, even with its stake below the minimum.
    function test_MarketWithOpenInterestCannotBeReplaced() public {
        (PerpMarket market, PoolTwapAdapter adapter) =
            _launch(pool, MarketTiers.Tier.Standard, 5000e6);
        address lp = makeAddr("lp");
        deal(address(usdc), lp, 200_000e6);
        vm.startPrank(lp);
        usdc.approve(address(market), 200_000e6);
        market.depositLiquidity(200_000e6);
        vm.stopPrank();
        address alice = makeAddr("alice");
        address bob = makeAddr("bob");
        _margin(market, alice, 10_000e6);
        _margin(market, bob, 2000e6);
        vm.prank(alice);
        market.trade(30_000e18, type(uint256).max);
        vm.prank(bob);
        market.trade(1000e18, type(uint256).max);

        // The price rises about 10%; alice's profit is paid from the creator stake first.
        pool.setTick(ONE_USDC_TICK + 1000);
        for (uint256 i; i < 70; ++i) {
            vm.warp(block.timestamp + 31 seconds);
            adapter.update();
        }
        vm.prank(alice);
        market.close(0);
        assertLt(market.creatorStake(), 5000e6);
        assertGt(market.longSize(), 0);
        assertFalse(factory.isInactive(address(market)));

        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.MarketExists.selector, pool, market));
        _tryCreate(pool, MarketTiers.Tier.Guarded);
        assertEq(factory.marketOf(address(pool)), address(market));
    }

    // -------------------------------------------------------------- roles

    function test_DeployerOnlyServesItsFactory() public {
        vm.expectRevert(abi.encodeWithSelector(MarketDeployer.NotFactory.selector, address(this)));
        deployer.deploy(
            IERC20(address(usdc)),
            IPriceAdapter(address(1)),
            MarketTiers.Tier.Standard,
            1_000_000e6,
            creator,
            treasury
        );
        vm.expectRevert(abi.encodeWithSelector(MarketDeployer.NotFactory.selector, address(this)));
        deployer.seedStake(PerpMarket(address(1)), IERC20(address(usdc)), 1);
    }

    function test_OnlyTheDeployerSeedsStake() public {
        (PerpMarket market,) =
            _launch(pool, MarketTiers.Tier.Standard, _min(MarketTiers.Tier.Standard));
        assertEq(market.deployer(), address(deployer));
        deal(address(usdc), creator, 100e6);
        vm.startPrank(creator);
        usdc.approve(address(market), 100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.NotDeployer.selector, creator));
        market.seedCreatorStake(100e6);
        vm.stopPrank();
    }

    // ------------------------------------------------------- live cap

    /// Liquidity pulled after launch lowers the live cap; opens and size increases stop while
    /// open interest is above it; reducing and closing still work.
    function test_PulledLiquidityBlocksOpensButNotCloses() public {
        (PerpMarket market, PoolTwapAdapter adapter) =
            _launch(pool, MarketTiers.Tier.Standard, 5000e6);
        address lp = makeAddr("lp");
        deal(address(usdc), lp, 200_000e6);
        vm.startPrank(lp);
        usdc.approve(address(market), 200_000e6);
        market.depositLiquidity(200_000e6);
        vm.stopPrank();

        address alice = makeAddr("alice");
        address bob = makeAddr("bob");
        _margin(market, alice, 10_000e6);
        _margin(market, bob, 10_000e6);
        vm.prank(alice);
        market.trade(20_000e18, type(uint256).max); // about 20,000 USDC long
        assertEq(market.openInterestCap(), market.maxOpenInterest());

        // Liquidity leaves; after 30 minutes the live cap is about a twentieth.
        pool.setLiquidity(DEEP / 20);
        vm.warp(block.timestamp + 30 minutes);
        adapter.update();
        (bool ok, uint256 live) = adapter.openInterestCap(adapter.source());
        assertTrue(ok);
        assertApproxEqRel(live, 4975e6, 0.01e18);
        assertEq(market.openInterestCap(), live);

        vm.prank(alice);
        vm.expectPartialRevert(IPerpMarket.OpenInterestCapExceeded.selector);
        market.trade(1e18, type(uint256).max);
        vm.prank(bob);
        vm.expectPartialRevert(IPerpMarket.OpenInterestCapExceeded.selector);
        market.trade(1000e18, type(uint256).max);

        vm.startPrank(alice);
        market.trade(-5000e18, 0);
        market.close(0);
        vm.stopPrank();
        (int256 size,,) = market.positions(alice);
        assertEq(size, 0);
    }

    function _margin(PerpMarket market, address who, uint256 amount) internal {
        deal(address(usdc), who, amount);
        vm.startPrank(who);
        usdc.approve(address(market), amount);
        market.depositMargin(amount);
        vm.stopPrank();
    }
}
