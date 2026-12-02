// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockPriceAdapter} from "../mocks/MockPriceAdapter.sol";
import {MockReentrantUSDC} from "../mocks/MockReentrantUSDC.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

contract PerpMarketTestBase is Test {
    bytes32 internal constant SOURCE = keccak256("pinned pool");
    uint256 internal constant MAX_OI = 1_000_000e6;
    uint256 internal constant BACKING = 100_000e6;

    TestUSDC internal usdc;
    MockPriceAdapter internal adapter;
    PerpMarket internal market;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal backer = makeAddr("backer");
    address internal creator = makeAddr("creator");
    address internal treasury = makeAddr("treasury");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        adapter = new MockPriceAdapter(SOURCE, 100e18);
        market = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        _back(market, backer, BACKING);
        _deposit(market, alice, 20_000e6);
        _deposit(market, bob, 20_000e6);
        _deposit(market, carol, 20_000e6);
    }

    function _newMarket(MarketTiers.Tier tier, uint256 maxOi) internal returns (PerpMarket) {
        return new PerpMarket(
            IERC20(address(usdc)), IPriceAdapter(address(adapter)), tier, maxOi, creator, treasury
        );
    }

    function _fund(PerpMarket m, address who, uint256 amount) internal {
        deal(address(usdc), who, usdc.balanceOf(who) + amount);
        vm.prank(who);
        usdc.approve(address(m), type(uint256).max);
    }

    function _deposit(PerpMarket m, address who, uint256 amount) internal {
        _fund(m, who, amount);
        vm.prank(who);
        m.depositMargin(amount);
    }

    /// @dev Backs `m` with `amount` in total: the creator's stake up to the tier minimum
    ///      first, the rest as liquidity from `who`.
    function _back(PerpMarket m, address who, uint256 amount) internal {
        uint256 minStake = MarketTiers.params(m.tier()).minCreatorStake;
        uint256 stake =
            m.creatorStake() >= minStake ? 0 : Math.min(amount, minStake - m.creatorStake());
        if (stake > 0) _stake(m, stake);
        if (amount > stake) _lp(m, who, amount - stake);
    }

    function _stake(PerpMarket m, uint256 amount) internal {
        _fund(m, creator, amount);
        vm.prank(creator);
        m.depositCreatorStake(amount);
    }

    function _lp(PerpMarket m, address who, uint256 amount) internal returns (uint256) {
        _fund(m, who, amount);
        vm.prank(who);
        return m.depositLiquidity(amount);
    }

    function _buy(PerpMarket m, address who, uint256 size)
        internal
        returns (IPerpMarket.TradeResult memory)
    {
        vm.prank(who);
        return m.trade(int256(size), type(uint256).max);
    }

    function _sell(PerpMarket m, address who, uint256 size)
        internal
        returns (IPerpMarket.TradeResult memory)
    {
        vm.prank(who);
        return m.trade(-int256(size), 0);
    }

    function _close(PerpMarket m, address who) internal returns (IPerpMarket.TradeResult memory) {
        (int256 size,,) = m.positions(who);
        vm.prank(who);
        return m.close(size > 0 ? 0 : type(uint256).max);
    }

    function _size(PerpMarket m, address who) internal view returns (int256 size) {
        (size,,) = m.positions(who);
    }

    function _entry(PerpMarket m, address who) internal view returns (uint256 entry) {
        (, entry,) = m.positions(who);
    }
}

contract PerpMarketTest is PerpMarketTestBase {
    // ---------------------------------------------------------- construction

    function test_PinsAdapterSourceAndTier() public view {
        assertEq(market.source(), SOURCE);
        assertEq(address(market.adapter()), address(adapter));
        assertEq(address(market.usdc()), address(usdc));
        assertEq(uint256(market.tier()), uint256(MarketTiers.Tier.Standard));
        assertEq(market.maxOpenInterest(), MAX_OI);
        assertEq(market.creator(), creator);
        assertEq(market.TRADING_FEE_BPS(), 6);
        assertEq(market.MIN_POSITION_NOTIONAL(), 10e6);
    }

    function test_TierPresets() public pure {
        MarketTiers.Params memory g = MarketTiers.params(MarketTiers.Tier.Guarded);
        assertEq(g.maxLeverage, 3);
        assertEq(g.maintenanceMarginBps, 1667);
        assertEq(g.skewCapRatioBps, 5000);
        assertEq(g.maxFundingBpsPerHour, 10);
        assertEq(g.maxSkewFeeBps, 50);
        assertEq(g.minCreatorStake, 2000e6);
        assertEq(g.liquidationTargetBps, 2500);
        MarketTiers.Params memory s = MarketTiers.params(MarketTiers.Tier.Standard);
        assertEq(s.maxLeverage, 5);
        assertEq(s.maintenanceMarginBps, 1000);
        assertEq(s.skewCapRatioBps, 10_000);
        assertEq(s.maxFundingBpsPerHour, 10);
        assertEq(s.maxSkewFeeBps, 50);
        assertEq(s.minCreatorStake, 5000e6);
        assertEq(s.liquidationTargetBps, 1500);
    }

    function test_RevertsOnZeroAddresses() public {
        IERC20 u = IERC20(address(usdc));
        IPriceAdapter a = IPriceAdapter(address(adapter));
        MarketTiers.Tier t = MarketTiers.Tier.Standard;
        vm.expectRevert(IMarketVault.ZeroAddress.selector);
        new PerpMarket(IERC20(address(0)), a, t, MAX_OI, creator, treasury);
        vm.expectRevert(IMarketVault.ZeroAddress.selector);
        new PerpMarket(u, IPriceAdapter(address(0)), t, MAX_OI, creator, treasury);
        vm.expectRevert(IMarketVault.ZeroAddress.selector);
        new PerpMarket(u, a, t, MAX_OI, address(0), treasury);
        vm.expectRevert(IMarketVault.ZeroAddress.selector);
        new PerpMarket(u, a, t, MAX_OI, creator, address(0));
    }

    function test_RevertsOnCollateralWithoutSixDecimals() public {
        MockERC20Decimals wide = new MockERC20Decimals("Wide", "W", 18);
        vm.expectRevert(IPerpMarket.UnsupportedCollateral.selector);
        new PerpMarket(
            IERC20(address(wide)),
            IPriceAdapter(address(adapter)),
            MarketTiers.Tier.Standard,
            MAX_OI,
            creator,
            treasury
        );
    }

    function test_RevertsOnOpenInterestCapBelowMinimumPosition() public {
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.InvalidMaxOpenInterest.selector, 9e6));
        _newMarket(MarketTiers.Tier.Standard, 9e6);
    }

    // ---------------------------------------------------------------- margin

    function test_DepositAndWithdraw() public {
        assertEq(market.margin(alice), 20_000e6);
        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        market.withdrawMargin(5000e6);
        assertEq(market.margin(alice), 15_000e6);
        assertEq(usdc.balanceOf(alice), before + 5000e6);
    }

    function test_ZeroAmountsRevert() public {
        vm.startPrank(alice);
        vm.expectRevert(IMarketVault.ZeroAmount.selector);
        market.depositMargin(0);
        vm.expectRevert(IMarketVault.ZeroAmount.selector);
        market.withdrawMargin(0);
        vm.expectRevert(IPerpMarket.ZeroSize.selector);
        market.trade(0, 0);
        vm.expectRevert(IPerpMarket.NoPosition.selector);
        market.close(0);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ opens

    function test_OpenLongAtMark() public {
        IPerpMarket.TradeResult memory r = _buy(market, alice, 10e18);
        assertEq(r.fillPrice, 100e18);
        assertEq(r.realizedPnl, 0);
        assertEq(r.tradingFee, 600_000);
        assertEq(r.skewFee, 25_000); // 0 to 1,000 USDC of skew on a 100,000 USDC cap
        assertEq(_size(market, alice), 10e18);
        assertEq(_entry(market, alice), 100e18);
        assertEq(market.margin(alice), 20_000e6 - 625_000);
        assertEq(market.longSize(), 10e18);
        // 0.6 USDC trading fee: 0.3 vault, 0.12 insurance, 0.12 treasury, 0.06 creator.
        // The 0.025 USDC skew fee goes to the vault in full.
        assertEq(market.backing(), BACKING + 300_000 + 25_000);
        assertEq(market.insurance(), 120_000);
        assertEq(market.treasuryOwed(), 120_000);
        assertEq(market.creatorFeesOwed(), 60_000);
    }

    function test_EveryTouchTriesAPriceUpdate() public {
        uint256 before = adapter.updateCalls();
        _buy(market, alice, 10e18);
        vm.prank(alice);
        market.withdrawMargin(1e6);
        market.settleFunding(alice);
        assertEq(adapter.updateCalls(), before + 3);
    }

    function test_OpenRevertsWhenMarkOutsideEntryBand() public {
        adapter.setBand(false);
        vm.expectRevert(IPerpMarket.MarkOutsideEntryBand.selector);
        _buy(market, alice, 10e18);
        vm.expectRevert(IPerpMarket.MarkOutsideEntryBand.selector);
        _sell(market, alice, 10e18);
    }

    function test_OpenRevertsUnlessLive() public {
        adapter.setStatus(PriceStatus.CloseOnly);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.PriceNotLive.selector, PriceStatus.CloseOnly)
        );
        _buy(market, alice, 10e18);
        adapter.setStatus(PriceStatus.Paused);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.PriceNotLive.selector, PriceStatus.Paused)
        );
        _buy(market, alice, 10e18);
    }

    function test_OpenRevertsWhenReferenceUnavailable() public {
        adapter.setRef(false, 0);
        vm.expectRevert(IPerpMarket.ReferenceUnavailable.selector);
        _buy(market, alice, 10e18);
    }

    function test_IncreaseBlockedButReduceAllowedWhenBandClosed() public {
        _buy(market, alice, 10e18);
        adapter.setBand(false);
        vm.expectRevert(IPerpMarket.MarkOutsideEntryBand.selector);
        _buy(market, alice, 1e18);
        _sell(market, alice, 5e18);
        assertEq(_size(market, alice), 5e18);
    }

    // ------------------------------------------------- fill at the worse price

    function test_BuysFillAtHigherOfMarkAndReference() public {
        adapter.setRef(true, 101e18);
        assertEq(_buy(market, alice, 10e18).fillPrice, 101e18);
        adapter.setRef(true, 99e18);
        assertEq(_buy(market, bob, 10e18).fillPrice, 100e18);
    }

    function test_SellsFillAtLowerOfMarkAndReference() public {
        adapter.setRef(true, 99e18);
        assertEq(_sell(market, alice, 10e18).fillPrice, 99e18);
        adapter.setRef(true, 101e18);
        assertEq(_sell(market, bob, 10e18).fillPrice, 100e18);
    }

    /// The mark lags at 100 while the 5-minute average is already 101.5. A long opened now
    /// fills at 101.5, so the gap is not a free profit once the mark catches up.
    function test_LongOpenCannotCaptureLaggingMarkGap() public {
        adapter.setRef(true, 101.5e18);
        IPerpMarket.TradeResult memory open = _buy(market, alice, 10e18);
        assertEq(open.fillPrice, 101.5e18);

        adapter.setPrice(101.5e18);
        IPerpMarket.TradeResult memory exit = _close(market, alice);
        assertEq(exit.realizedPnl, 0);
        assertLt(market.margin(alice), 20_000e6);
        assertEq(
            market.margin(alice),
            20_000e6 - open.tradingFee - open.skewFee - exit.tradingFee - exit.skewFee
        );
    }

    /// Same for a short: mark lags high at 101.5 while the average is 100.
    function test_ShortOpenCannotCaptureLaggingMarkGap() public {
        adapter.setMark(101.5e18);
        adapter.setRef(true, 100e18);
        IPerpMarket.TradeResult memory open = _sell(market, alice, 10e18);
        assertEq(open.fillPrice, 100e18);

        adapter.setPrice(100e18);
        IPerpMarket.TradeResult memory exit = _close(market, alice);
        assertEq(exit.realizedPnl, 0);
        assertLt(market.margin(alice), 20_000e6);
    }

    function testFuzz_RoundTripNeverProfits(
        uint256 mark,
        uint256 refOffsetBps,
        bool refAbove,
        uint256 size,
        bool long
    ) public {
        mark = bound(mark, 1e16, 1e22);
        refOffsetBps = bound(refOffsetBps, 0, 200);
        uint256 ref = refAbove
            ? mark + Math.mulDiv(mark, refOffsetBps, 10_000)
            : mark - Math.mulDiv(mark, refOffsetBps, 10_000);
        adapter.setMark(mark);
        adapter.setRef(true, ref);
        // Between the minimum position and 5,000 USDC of notional.
        size = bound(size, Math.mulDiv(11e6, 1e30, mark) + 1, Math.mulDiv(5000e6, 1e30, ref + mark));

        uint256 before = market.margin(alice);
        if (long) _buy(market, alice, size);
        else _sell(market, alice, size);
        _close(market, alice);
        assertLt(market.margin(alice), before);
    }

    function test_ClosesFillAtWorsePrice() public {
        _buy(market, alice, 10e18);
        adapter.setMark(110e18);
        adapter.setRef(true, 108e18);
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.fillPrice, 108e18);
        assertEq(r.realizedPnl, 80e6);
    }

    function test_LimitPriceIsCheckedAgainstFill() public {
        adapter.setRef(true, 101e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.SlippageExceeded.selector, 101e18, 100.9e18)
        );
        vm.prank(alice);
        market.trade(10e18, 100.9e18);

        adapter.setRef(true, 99e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.SlippageExceeded.selector, 99e18, 99.5e18)
        );
        vm.prank(alice);
        market.trade(-10e18, 99.5e18);

        vm.prank(alice);
        market.trade(-10e18, 99e18);
    }

    function test_FlipFillsBothLegsAtWorsePrice() public {
        _buy(market, alice, 10e18);
        adapter.setMark(105e18);
        adapter.setRef(true, 104e18);
        IPerpMarket.TradeResult memory r = _sell(market, alice, 20e18);
        assertEq(r.fillPrice, 104e18);
        assertEq(r.realizedPnl, 40e6);
        assertEq(_size(market, alice), -10e18);
        assertEq(_entry(market, alice), 104e18);
    }

    function test_FlipBlockedWhenBandClosed() public {
        _buy(market, alice, 10e18);
        adapter.setBand(false);
        vm.expectRevert(IPerpMarket.MarkOutsideEntryBand.selector);
        _sell(market, alice, 20e18);
    }

    // --------------------------------------------------- closing in any state

    function test_CloseAllowedInEveryStatus() public {
        _buy(market, alice, 10e18);
        _buy(market, bob, 10e18);
        _buy(market, carol, 10e18);
        adapter.setStatus(PriceStatus.CloseOnly);
        _close(market, alice);
        adapter.setStatus(PriceStatus.Paused);
        adapter.setBand(false);
        _close(market, bob);
        adapter.setRef(false, 0);
        adapter.setUpdateReverts(true);
        _close(market, carol);
        assertEq(market.longSize(), 0);
    }

    function test_PausedCloseClampsProfit() public {
        _buy(market, alice, 10e18);
        uint256 marginAfterOpen = market.margin(alice);
        adapter.setPrice(120e18);
        adapter.setStatus(PriceStatus.Paused);
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.realizedPnl, 0);
        assertEq(market.margin(alice), marginAfterOpen - r.tradingFee);
    }

    function test_PausedCloseRealizesLoss() public {
        _buy(market, alice, 10e18);
        adapter.setPrice(80e18);
        adapter.setStatus(PriceStatus.Paused);
        assertEq(_close(market, alice).realizedPnl, -200e6);
    }

    function test_UnreadableReferenceClampsProfitAndFillsAtMark() public {
        _buy(market, alice, 10e18);
        adapter.setMark(120e18);
        adapter.setRef(false, 0);
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.fillPrice, 120e18);
        assertEq(r.realizedPnl, 0);
    }

    function test_UnreadableReferenceRealizesLoss() public {
        _sell(market, alice, 10e18);
        adapter.setMark(120e18);
        adapter.setRef(false, 0);
        assertEq(_close(market, alice).realizedPnl, -200e6);
    }

    // ------------------------------------------------------- open interest cap

    function test_OpenInterestCapPerSide() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, 5000e6);
        _back(m, backer, BACKING);
        _deposit(m, alice, 20_000e6);
        _deposit(m, bob, 20_000e6);

        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 6000e6, 5000e6)
        );
        _buy(m, alice, 60e18);

        _buy(m, alice, 40e18);
        _sell(m, bob, 40e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 5100e6, 5000e6)
        );
        _sell(m, bob, 11e18);
    }

    function test_ReduceAllowedAboveOpenInterestCap() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, 5000e6);
        _back(m, backer, BACKING);
        _deposit(m, alice, 20_000e6);
        _buy(m, alice, 40e18);
        adapter.setPrice(150e18); // 6,000 USDC of longs now
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 6150e6, 5000e6)
        );
        _buy(m, alice, 1e18);
        _sell(m, alice, 10e18);
        assertEq(_size(m, alice), 30e18);
    }

    // -------------------------------------------------- live open-interest cap

    function test_EffectiveCapIsLowerOfLaunchAndLive() public {
        assertEq(market.openInterestCap(), MAX_OI);
        adapter.setOpenInterestCap(true, 50_000e6);
        assertEq(market.openInterestCap(), 50_000e6);
        adapter.setOpenInterestCap(true, 2 * MAX_OI);
        assertEq(market.openInterestCap(), MAX_OI);
        // A live cap that cannot be read counts as zero.
        adapter.setOpenInterestCap(false, 2 * MAX_OI);
        assertEq(market.openInterestCap(), 0);
    }

    /// While open interest is above the live cap, opens and size increases revert; trades that
    /// narrow the skew within the cap on their side, reductions and closes still go through.
    function test_LiveCapBlocksOpensAboveItButNotReduces() public {
        _buy(market, alice, 100e18); // 10,000 USDC long
        adapter.setOpenInterestCap(true, 5000e6);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 10_100e6, 5000e6)
        );
        _buy(market, alice, 1e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 10_100e6, 5000e6)
        );
        _buy(market, carol, 1e18);

        _sell(market, bob, 40e18);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 5100e6, 5000e6)
        );
        _sell(market, bob, 11e18);

        _sell(market, alice, 50e18);
        assertEq(_size(market, alice), 50e18);
        _close(market, alice);
        _close(market, bob);
        assertEq(market.longSize() + market.shortSize(), 0);
    }

    function test_UnreadableLiveCapBlocksOpensNotCloses() public {
        _buy(market, alice, 10e18);
        adapter.setOpenInterestCap(false, 0);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.OpenInterestCapExceeded.selector, 1100e6, 0)
        );
        _buy(market, alice, 1e18);
        _close(market, alice);
        assertEq(_size(market, alice), 0);
    }

    // ------------------------------------------------------------ stake seed

    function test_DeployerSeedsCreatorStake() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        assertEq(m.deployer(), address(this));
        deal(address(usdc), address(this), 5000e6);
        usdc.approve(address(m), 5000e6);
        vm.expectEmit(false, false, false, true, address(m));
        emit IMarketVault.CreatorStakeDeposited(5000e6);
        m.seedCreatorStake(5000e6);
        assertEq(m.creatorStake(), 5000e6);
        assertEq(usdc.balanceOf(address(m)), 5000e6);

        vm.expectRevert(IMarketVault.ZeroAmount.selector);
        m.seedCreatorStake(0);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.NotDeployer.selector, creator));
        m.seedCreatorStake(1);
    }

    // ---------------------------------------------------- skew cap, leverage

    function test_SkewCapUsesTierRatio() public {
        PerpMarket g = _newMarket(MarketTiers.Tier.Guarded, MAX_OI);
        _back(g, backer, BACKING);
        assertEq(g.skewCap(), 50_000e6);
        _deposit(g, alice, 80_000e6);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.SkewCapExceeded.selector, 60_000e6, 50_000e6)
        );
        _buy(g, alice, 600e18);
    }

    function test_CrowdedSideLeverageStepsDown() public {
        address dave = makeAddr("dave");
        address erin = makeAddr("erin");
        _deposit(market, dave, 10_000e6);
        _deposit(market, erin, 20_000e6);
        // 50,000 USDC long at 50% of the skew cap: 3x, so 16,666.666667 USDC of margin.
        vm.expectRevert(
            abi.encodeWithSelector(
                IPerpMarket.InsufficientMargin.selector, 16_666_666_667, 10_000e6 - 92_500_000
            )
        );
        _buy(market, dave, 500e18);
        _buy(market, erin, 500e18);
        assertEq(_size(market, erin), 500e18);
    }

    function test_ThinSideKeepsFullLeverage() public {
        address erin = makeAddr("erin");
        address frank = makeAddr("frank");
        address gina = makeAddr("gina");
        _deposit(market, erin, 20_000e6);
        _buy(market, erin, 500e18);
        // 40,000 USDC short shrinks the skew: full 5x, 8,000 USDC of margin, 24 USDC fee.
        _deposit(market, frank, 8100e6);
        _sell(market, frank, 400e18);
        // Skew is now 10,000 USDC long. A 10,000 USDC short brings it to zero: still thin,
        // so 5x: 2,000 USDC of margin and a 6 USDC fee.
        _deposit(market, gina, 2005e6);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.InsufficientMargin.selector, 2000e6, 1999e6)
        );
        _sell(market, gina, 100e18);
        _deposit(market, gina, 1e6);
        _sell(market, gina, 100e18);
    }

    function test_CrowdedSideAtSkewCapGetsOneTimesLeverage() public {
        address henry = makeAddr("henry");
        _deposit(market, henry, 100_309e6);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.InsufficientMargin.selector, 100_000e6, 99_999e6)
        );
        _buy(market, henry, 1000e18);
        _deposit(market, henry, 1e6);
        _buy(market, henry, 1000e18);
        assertEq(_size(market, henry), 1000e18);
    }

    // ---------------------------------------------------------- minimum size

    function test_OpenBelowMinimumReverts() public {
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.PositionBelowMinimum.selector, 9e6));
        _buy(market, alice, 0.09e18);
    }

    function test_ReduceLeavingDustMustCloseFully() public {
        _buy(market, alice, 1e18);
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.PositionBelowMinimum.selector, 5e6));
        _sell(market, alice, 0.95e18);
        _sell(market, alice, 1e18);
        assertEq(_size(market, alice), 0);
    }

    // ----------------------------------------------------------- self trades

    function test_BackerCannotTrade() public {
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, backer));
        vm.prank(backer);
        market.depositMargin(1e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, backer));
        _buy(market, backer, 1e18);
    }

    function test_CreatorCannotTrade() public {
        _fund(market, creator, 100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, creator));
        vm.prank(creator);
        market.depositMargin(100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, creator));
        _buy(market, creator, 1e18);
    }

    function test_TraderCannotBack() public {
        _fund(market, alice, 100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, alice));
        vm.prank(alice);
        market.depositLiquidity(100e6);
    }

    function test_NewBackerCannotThenTrade() public {
        address zed = makeAddr("zed");
        _back(market, zed, 100e6);
        assertTrue(market.isBacker(zed));
        _fund(market, zed, 100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, zed));
        vm.prank(zed);
        market.depositMargin(100e6);
    }

    function test_CreatorMayBack() public {
        _back(market, creator, 100e6);
        assertTrue(market.isBacker(creator));
    }

    // -------------------------------------------------------------- bad debt

    function test_LossBeyondMarginBecomesBadDebt() public {
        address dave = makeAddr("dave");
        _deposit(market, dave, 2500e6);
        _buy(market, dave, 100e18);
        uint256 marginBefore = market.margin(dave);
        adapter.setPrice(50e18);

        vm.expectEmit(true, false, false, true, address(market));
        emit IMarketVault.BadDebt(dave, 5000e6 - marginBefore);
        IPerpMarket.TradeResult memory r = _close(market, dave);

        assertEq(r.realizedPnl, -5000e6);
        assertEq(market.margin(dave), 0);
        assertEq(market.badDebt(), 5000e6 - marginBefore);
    }

    // ---------------------------------------------------------------- funding

    function test_FundingCrowdedPaysThinReceives() public {
        _buy(market, alice, 100e18);
        _sell(market, bob, 50e18);
        uint256 a0 = market.margin(alice);
        uint256 b0 = market.margin(bob);
        uint256 k0 = market.backing();
        uint256 cap = market.skewCap();

        vm.warp(vm.getBlockTimestamp() + 1 hours);
        market.settleFunding(alice);
        market.settleFunding(bob);

        uint256 skewNotional = MarketMath.notional(50e18, 100e18, Math.Rounding.Ceil);
        int256 delta = int256(MarketMath.fundingIndexDelta(100e18, 10, 1 hours, skewNotional, cap));
        int256 aliceOwes = MarketMath.fundingOwed(100e18, delta);
        int256 bobOwes = MarketMath.fundingOwed(50e18, -delta);
        assertGt(aliceOwes, 0);
        assertLt(bobOwes, 0);
        assertEq(market.margin(alice), a0 - uint256(aliceOwes));
        assertEq(market.margin(bob), b0 + uint256(-bobOwes));
        assertEq(market.backing(), k0 + uint256(aliceOwes) - uint256(-bobOwes));
        assertEq(market.longFundingIndex(), delta);
        assertEq(market.shortFundingIndex(), -delta);
    }

    function test_NoFundingWhenBalanced() public {
        _buy(market, alice, 50e18);
        _sell(market, bob, 50e18);
        uint256 a0 = market.margin(alice);
        vm.warp(vm.getBlockTimestamp() + 30 days);
        market.settleFunding(alice);
        assertEq(market.margin(alice), a0);
        assertEq(market.longFundingIndex(), 0);
    }

    function test_PendingFundingView() public {
        _buy(market, alice, 100e18);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        int256 pending = market.pendingFunding(alice);
        uint256 before = market.margin(alice);
        market.settleFunding(alice);
        assertEq(int256(before) - int256(market.margin(alice)), pending);
    }

    function testFuzz_LazyFundingMatchesFrequentSettlement(uint256 steps, uint256 dt) public {
        steps = bound(steps, 1, 48);
        dt = bound(dt, 1, 6 hours);
        _buy(market, alice, 50e18);
        _buy(market, carol, 50e18);
        _sell(market, bob, 20e18);
        uint256 aStart = market.margin(alice);
        uint256 cStart = market.margin(carol);
        for (uint256 i; i < steps; ++i) {
            vm.warp(vm.getBlockTimestamp() + dt);
            market.settleFunding(alice);
        }
        market.settleFunding(carol);
        uint256 alicePaid = aStart - market.margin(alice);
        uint256 carolPaid = cStart - market.margin(carol);
        // Settling more often can only round against the trader more often.
        assertGe(alicePaid, carolPaid);
        assertLe(alicePaid - carolPaid, steps);
    }

    function test_FundingDebitNeverTakesMarginBelowZero() public {
        address dave = makeAddr("dave");
        _deposit(market, dave, 2500e6);
        _buy(market, dave, 100e18);
        uint256 debtBefore = market.badDebt();
        vm.warp(vm.getBlockTimestamp() + 3650 days);
        int256 owed = market.pendingFunding(dave);
        uint256 marginBefore = market.margin(dave);
        assertGt(uint256(owed), marginBefore);

        market.settleFunding(dave);
        assertEq(market.margin(dave), 0);
        assertEq(market.badDebt(), debtBefore + uint256(owed) - marginBefore);
        market.settleFunding(dave);
    }

    // ------------------------------------------------------------- withdrawals

    function test_WithdrawIgnoresUnrealizedProfit() public {
        _buy(market, alice, 100e18);
        uint256 atEntry = market.withdrawable(alice);
        adapter.setPrice(150e18);
        assertLe(market.withdrawable(alice), atEntry);
        assertLe(market.withdrawable(alice), market.margin(alice));
    }

    function test_WithdrawCountsUnrealizedLoss() public {
        _buy(market, alice, 100e18);
        adapter.setPrice(90e18);
        assertLe(market.withdrawable(alice), market.margin(alice) - 1000e6);
    }

    function test_WithdrawCountsLossAtWorsePrice() public {
        _buy(market, alice, 100e18);
        adapter.setRef(true, 95e18); // mark still 100
        assertLe(market.withdrawable(alice), market.margin(alice) - 500e6);
    }

    function test_WithdrawAboveWithdrawableReverts() public {
        _buy(market, alice, 100e18);
        uint256 free = market.withdrawable(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.WithdrawTooLarge.selector, free + 1, free)
        );
        vm.prank(alice);
        market.withdrawMargin(free + 1);
        vm.prank(alice);
        market.withdrawMargin(free);
    }

    function test_FullExitAfterCloseInAnyState() public {
        _buy(market, alice, 100e18);
        adapter.setStatus(PriceStatus.Paused);
        adapter.setBand(false);
        adapter.setRef(false, 0);
        adapter.setUpdateReverts(true);
        _close(market, alice);
        uint256 all = market.margin(alice);
        assertEq(market.withdrawable(alice), all);
        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        market.withdrawMargin(all);
        assertEq(market.margin(alice), 0);
        assertEq(usdc.balanceOf(alice), before + all);
    }

    // ------------------------------------------------------ stale-price closes

    /// In CloseOnly the mark can be minutes old: a close realizes losses but no profit, so
    /// nobody profits from a stale price.
    function test_CloseOnlyCloseClampsProfit() public {
        _buy(market, alice, 10e18);
        uint256 marginAfterOpen = market.margin(alice);
        adapter.setPrice(120e18);
        adapter.setStatus(PriceStatus.CloseOnly);
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.realizedPnl, 0);
        assertEq(r.profitPaid, 0);
        assertEq(market.margin(alice), marginAfterOpen - r.tradingFee);
    }

    function test_CloseOnlyCloseRealizesLoss() public {
        _buy(market, alice, 10e18);
        adapter.setPrice(80e18);
        adapter.setStatus(PriceStatus.CloseOnly);
        assertEq(_close(market, alice).realizedPnl, -200e6);
    }

    function test_CloseOnlyReduceClampsProfit() public {
        _sell(market, alice, 10e18);
        adapter.setPrice(90e18);
        adapter.setStatus(PriceStatus.CloseOnly);
        assertEq(_buy(market, alice, 4e18).realizedPnl, 0);
        adapter.setStatus(PriceStatus.Live);
        assertEq(_buy(market, alice, 4e18).realizedPnl, 40e6);
    }

    // --------------------------------------------------- price and size bounds

    function test_Bounds() public view {
        assertEq(market.MAX_PRICE(), 1e30);
        assertEq(market.MAX_SIDE_SIZE(), 1e40);
    }

    function test_OpenRevertsAtMaxPrice() public {
        adapter.setPrice(1e30);
        vm.expectRevert(IPerpMarket.PriceOutOfRange.selector);
        _buy(market, alice, 20e6);
        adapter.setPrice(1e30 - 1);
        _buy(market, alice, 20e6);
    }

    function test_OpenRevertsWhenReferenceAtMaxPrice() public {
        adapter.setPrice(0.99e30);
        adapter.setRef(true, 1e30);
        vm.expectRevert(IPerpMarket.PriceOutOfRange.selector);
        _sell(market, alice, 20e6);
    }

    /// Above the maximum the market values everything at the maximum, so a close still runs.
    function test_MarkAboveMaxPriceValuedAtMax() public {
        _buy(market, alice, 10e18);
        adapter.setPrice(5e45);
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.fillPrice, 1e30);
        assertEq(_size(market, alice), 0);
    }

    function test_OpenBeyondSideSizeReverts() public {
        // At a price of one unit, the largest side is 10,000 USDC of notional.
        adapter.setPrice(1);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.SideSizeExceeded.selector, 1e40 + 1, 1e40)
        );
        _buy(market, alice, 1e40 + 1);
        _buy(market, alice, 6e39);
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.SideSizeExceeded.selector, 1.1e40, 1e40));
        _buy(market, bob, 5e39);
        _buy(market, bob, 4e39);
        assertEq(market.longSize(), 1e40);
        // Reducing is never blocked.
        _sell(market, alice, 1e39);
    }

    /// Exit never bricks: from any entry inside the bounds, to any later price, the position
    /// can be liquidated if due, closed, and all margin withdrawn.
    function testFuzz_ExitNeverBricksAtExtremePrices(
        uint256 entry,
        uint256 exit,
        uint256 secs,
        bool short
    ) public {
        entry = bound(entry, 1, 1e30 - 1);
        exit = bound(exit, 1, type(uint192).max);
        adapter.setPrice(entry);
        // About 1,000 USDC of notional, whatever the price.
        uint256 size = Math.min(Math.mulDiv(1000e6, 1e30, entry), 1e40);
        if (MarketMath.notional(size, entry, Math.Rounding.Floor) < 20e6) return;
        if (short) _sell(market, alice, size);
        else _buy(market, alice, size);
        _sell(market, bob, size / 2 + 1);

        adapter.setPrice(exit);
        vm.warp(block.timestamp + bound(secs, 0, 365 days));
        market.navForWithdrawal();
        market.navForDeposit();
        market.traderClaims();
        market.haircutRatio();
        market.withdrawable(alice);
        if (market.isLiquidatable(alice)) {
            vm.prank(carol);
            market.liquidate(alice);
        }
        if (_size(market, alice) != 0) _close(market, alice);
        _close(market, bob);
        uint256 all = market.margin(alice);
        if (all > 0) {
            vm.prank(alice);
            market.withdrawMargin(all);
        }
        assertEq(market.margin(alice), 0);
    }

    // -------------------------------------------------------- reentrancy

    function test_UsdcMovingFunctionsCannotBeReentered() public {
        MockReentrantUSDC r = new MockReentrantUSDC();
        PerpMarket m = new PerpMarket(
            IERC20(address(r)),
            IPriceAdapter(address(adapter)),
            MarketTiers.Tier.Standard,
            MAX_OI,
            creator,
            treasury
        );
        r.mint(alice, 1000e6);
        r.mint(backer, 1000e6);
        vm.prank(alice);
        r.approve(address(m), type(uint256).max);
        vm.prank(backer);
        r.approve(address(m), type(uint256).max);

        bytes memory reentered =
            abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);

        // Deposit calling back into withdraw.
        r.arm(address(m), abi.encodeCall(m.withdrawMargin, (1)));
        vm.prank(alice);
        m.depositMargin(100e6);
        assertFalse(r.lastCallSucceeded());
        assertEq(r.lastRevertData(), reentered);

        // Withdraw calling back into deposit.
        r.arm(address(m), abi.encodeCall(m.depositMargin, (1)));
        vm.prank(alice);
        m.withdrawMargin(50e6);
        assertFalse(r.lastCallSucceeded());
        assertEq(r.lastRevertData(), reentered);

        // Liquidity deposit calling back into a liquidity deposit.
        r.arm(address(m), abi.encodeCall(m.depositLiquidity, (1)));
        vm.prank(backer);
        m.depositLiquidity(100e6);
        assertFalse(r.lastCallSucceeded());
        assertEq(r.lastRevertData(), reentered);

        assertEq(m.margin(alice), 50e6);
        assertEq(r.balanceOf(address(m)), 150e6);
    }
}
