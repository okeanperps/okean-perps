// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {MockReentrantUSDC} from "../mocks/MockReentrantUSDC.sol";
import {PerpMarketTestBase} from "./PerpMarket.t.sol";

/// @dev The base market is Standard tier (maintenance 10%, target 15%) with 100,000 USDC of
///      backing at a price of 100. Most tests use dave: 2,500 USDC of margin, long 100 tokens
///      (10,000 USDC of notional), about 2,491.5 USDC of margin left after fees.
contract LiquidationTest is PerpMarketTestBase {
    uint256 internal constant BPS = 10_000;

    address internal dave = makeAddr("dave");
    address internal keeper = makeAddr("keeper");

    function _openLong(address who, uint256 deposit, uint256 size) internal {
        _deposit(market, who, deposit);
        _buy(market, who, size);
    }

    function _openShort(address who, uint256 deposit, uint256 size) internal {
        _deposit(market, who, deposit);
        _sell(market, who, size);
    }

    function _liquidate(address account, address caller)
        internal
        returns (IPerpMarket.LiquidationResult memory)
    {
        vm.prank(caller);
        return market.liquidate(account);
    }

    function _healthOf(PerpMarket m, address who) internal view returns (int256, uint256) {
        return (m.equity(who), m.maintenanceMargin(who));
    }

    function _notional(int256 size, uint256 price) internal pure returns (uint256) {
        uint256 abs = uint256(size > 0 ? size : -size);
        return MarketMath.notional(abs, price, Math.Rounding.Ceil);
    }

    /// Opposite positions held by alice and bob keep open interest up so the insurance fund
    /// takes its fee share; carol then trades back and forth until it holds `amount`.
    function _growInsurance(uint256 amount) internal {
        _buy(market, alice, 100e18);
        _sell(market, bob, 100e18);
        while (market.insurance() < amount) {
            _buy(market, carol, 100e18);
            _sell(market, carol, 100e18);
        }
    }

    // ------------------------------------------------------------ constants

    function test_Constants() public {
        assertEq(market.LIQUIDATION_FEE_BPS(), 100);
        assertEq(market.LIQUIDATION_BOUNTY_CAP(), 100e6);
        assertEq(market.UNDERWATER_BOUNTY(), 5e6);
        assertEq(market.liquidationTargetBps(), 1500);
        assertEq(_newMarket(MarketTiers.Tier.Guarded, MAX_OI).liquidationTargetBps(), 2500);
    }

    /// Every tier's target sits above maintenance, below initial margin, and above the fee,
    /// so a partial cut always moves an account towards health.
    function test_TargetsSitBetweenMaintenanceAndInitialMargin() public pure {
        for (uint256 i; i < 2; ++i) {
            MarketTiers.Params memory p = MarketTiers.params(MarketTiers.Tier(i));
            assertGt(p.liquidationTargetBps, p.maintenanceMarginBps);
            assertLt(p.liquidationTargetBps, BPS / p.maxLeverage);
            assertGt(p.liquidationTargetBps, MarketMath.LIQUIDATION_FEE_BPS);
        }
    }

    // --------------------------------------------------------------- health

    function test_NoPositionReverts() public {
        assertFalse(market.isLiquidatable(alice));
        vm.expectRevert(IPerpMarket.NoPosition.selector);
        _liquidate(alice, keeper);
        vm.expectRevert(IPerpMarket.NoPosition.selector);
        _liquidate(makeAddr("nobody"), keeper);
    }

    function test_HealthyAccountReverts() public {
        _openLong(dave, 2500e6, 100e18);
        (int256 eq, uint256 maint) = _healthOf(market, dave);
        assertFalse(market.isLiquidatable(dave));
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.AccountHealthy.selector, eq, maint));
        _liquidate(dave, keeper);
    }

    function test_ExactlyAtMaintenanceIsHealthy() public {
        _openLong(dave, 2500e6, 100e18);
        // 2,350 of margin at 85: equity 2,350 - 1,500 = 850, maintenance 10% of 8,500 = 850.
        uint256 excess = market.margin(dave) - 2350e6;
        vm.prank(dave);
        market.withdrawMargin(excess);
        adapter.setPrice(85e18);
        (int256 eq, uint256 maint) = _healthOf(market, dave);
        assertEq(eq, 850e6);
        assertEq(maint, 850e6);
        assertFalse(market.isLiquidatable(dave));
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.AccountHealthy.selector, eq, maint));
        _liquidate(dave, keeper);

        adapter.setPrice(84.99e18);
        assertTrue(market.isLiquidatable(dave));
        _liquidate(dave, keeper);
    }

    /// Health is judged at the mark only: a reference far below it cannot trigger anything.
    function test_HealthUsesMarkNotReference() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setMark(85e18);
        adapter.setRef(true, 70e18);
        assertFalse(market.isLiquidatable(dave));
        vm.expectPartialRevert(IPerpMarket.AccountHealthy.selector);
        _liquidate(dave, keeper);
    }

    /// Funding is settled before the health check, so funding alone can make an account
    /// liquidatable.
    function test_FundingAloneMakesAccountLiquidatable() public {
        _openLong(dave, 2500e6, 100e18);
        assertFalse(market.isLiquidatable(dave));
        vm.warp(block.timestamp + 70 days); // about 1 USDC an hour against 1,491.5 of room
        assertTrue(market.isLiquidatable(dave));
        assertGt(market.pendingFunding(dave), 1491.5e6);

        uint256 m0 = market.margin(dave);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertGt(r.sizeClosed, 0);
        // Funding, the loss and the fee all came out of margin; the price never moved.
        assertEq(r.realizedPnl, 0);
        assertLt(market.margin(dave), m0 - r.fee);
        assertEq(market.pendingFunding(dave), 0);
    }

    // -------------------------------------------------------------- partial

    function test_PartialCutRestoresTarget() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        (int256 eq0,) = _healthOf(market, dave);
        uint256 m0 = market.margin(dave);
        uint256 ins0 = market.insurance();
        assertTrue(market.isLiquidatable(dave));

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);

        // The smallest cut that brings equity back to 15% of what is left, after the fee.
        uint256 cutN = MarketMath.liquidationCut(eq0, _notional(100e18, 83e18), 1500, 100);
        int256 expectedCut = int256(Math.mulDiv(cutN, 1e30, 83e18, Math.Rounding.Ceil));
        assertEq(r.sizeClosed, expectedCut);
        assertEq(r.sizeLeft, 100e18 - expectedCut);
        assertEq(_size(market, dave), r.sizeLeft);
        assertEq(market.longSize(), uint256(r.sizeLeft));
        assertEq(r.price, 83e18);
        assertEq(r.realizedPnl, MarketMath.pnl(r.sizeClosed, 100e18, 83e18));
        assertEq(r.profitPaid, 0);

        // 1% of the cut at the mark; half to the caller, half to insurance.
        assertEq(r.fee, MarketMath.liquidationFee(_notional(r.sizeClosed, 83e18)));
        assertEq(r.bounty, r.fee / 2);
        assertEq(r.insuranceBounty, 0);
        assertEq(usdc.balanceOf(keeper), r.bounty);
        assertEq(market.insurance(), ins0 + r.fee - r.bounty);
        assertEq(int256(market.margin(dave)), int256(m0) + r.realizedPnl - int256(r.fee));

        // Back at the target, up to rounding, and not liquidatable again.
        (int256 eq1, uint256 maint1) = _healthOf(market, dave);
        assertGe(eq1, int256(maint1));
        assertGe(eq1 * int256(BPS) + 5 * int256(BPS), int256(1500 * _notional(r.sizeLeft, 83e18)));
        assertFalse(market.isLiquidatable(dave));
        vm.expectPartialRevert(IPerpMarket.AccountHealthy.selector);
        _liquidate(dave, keeper);
    }

    function test_PartialCutOfShort() public {
        _openShort(dave, 2500e6, 100e18);
        adapter.setPrice(117e18);
        assertTrue(market.isLiquidatable(dave));

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertLt(r.sizeClosed, 0);
        assertLt(r.sizeLeft, 0);
        assertEq(r.sizeClosed + r.sizeLeft, -100e18);
        assertEq(market.shortSize(), uint256(-r.sizeLeft));
        (int256 eq1, uint256 maint1) = _healthOf(market, dave);
        assertGe(eq1, int256(maint1));
    }

    function test_GuardedTierRestoresItsTarget() public {
        PerpMarket g = _newMarket(MarketTiers.Tier.Guarded, MAX_OI);
        _back(g, makeAddr("guardedBacker"), 100_000e6);
        _deposit(g, dave, 4500e6);
        _buy(g, dave, 100e18);
        adapter.setPrice(65e18);
        assertTrue(g.isLiquidatable(dave));

        vm.prank(keeper);
        IPerpMarket.LiquidationResult memory r = g.liquidate(dave);
        assertGt(r.sizeLeft, 0);
        (int256 eq1, uint256 maint1) = _healthOf(g, dave);
        assertGe(eq1, int256(maint1));
        assertGe(eq1 * int256(BPS) + 5 * int256(BPS), int256(2500 * _notional(r.sizeLeft, 65e18)));
    }

    // ----------------------------------------------------------------- full

    function test_FullCloseWhenRemainderBelowMinimum() public {
        // 20 USDC of notional; at 80 the cut would leave about 6 USDC, under the minimum.
        _openLong(dave, 5e6, 0.2e18);
        adapter.setPrice(80e18);
        (int256 eq0,) = _healthOf(market, dave);
        assertGt(eq0, 0);
        uint256 cutN = MarketMath.liquidationCut(eq0, _notional(0.2e18, 80e18), 1500, 100);
        assertLt(cutN, _notional(0.2e18, 80e18));
        uint256 m0 = market.margin(dave);

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.sizeClosed, 0.2e18);
        assertEq(r.sizeLeft, 0);
        assertEq(_size(market, dave), 0);
        assertEq(r.fee, 0.16e6);
        assertEq(market.margin(dave), m0 - 4e6 - 0.16e6);
    }

    function test_FullCloseWhenCutCoversPosition() public {
        _openLong(dave, 2500e6, 100e18);
        uint256 m0 = market.margin(dave);
        // Equity of about 11.5 against a 75.2 fee on the whole position.
        adapter.setPrice(75.2e18);
        uint256 debt0 = market.badDebt();

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.sizeLeft, 0);
        assertEq(r.realizedPnl, -2480e6);
        // The fee is capped at what is left, so it never creates bad debt.
        assertEq(r.fee, m0 - 2480e6);
        assertLt(r.fee, MarketMath.liquidationFee(_notional(100e18, 75.2e18)));
        assertEq(r.bounty, r.fee / 2);
        assertEq(r.insuranceBounty, 0);
        assertEq(market.margin(dave), 0);
        assertEq(market.badDebt(), debt0);
    }

    function test_FullCloseWhenUnderwater() public {
        _openLong(dave, 2500e6, 100e18);
        uint256 m0 = market.margin(dave);
        uint256 debt0 = market.badDebt();
        adapter.setPrice(70e18);

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.sizeClosed, 100e18);
        assertEq(r.sizeLeft, 0);
        assertEq(r.realizedPnl, -3000e6);
        assertEq(r.fee, 0);
        // Insurance cannot pay the flat bounty after covering the bad debt.
        assertEq(market.insurance(), 0);
        assertEq(r.bounty, 0);
        assertEq(r.insuranceBounty, 0);
        assertEq(usdc.balanceOf(keeper), 0);
        assertEq(market.margin(dave), 0);
        assertEq(market.badDebt(), debt0 + 3000e6 - m0);
        assertEq(market.longSize(), 0);
    }

    // ------------------------------------------------------ underwater bounty

    function test_UnderwaterPaysFlatBountyFromInsurance() public {
        _growInsurance(50e6);
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(75e18); // 2,500 of loss against about 2,491.5 of margin
        uint256 ins0 = market.insurance();
        uint256 debt0 = market.badDebt();

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        uint256 debt = market.badDebt() - debt0;
        assertGt(debt, 0);
        assertEq(r.fee, 0);
        assertEq(r.bounty, 5e6);
        assertEq(r.insuranceBounty, 5e6);
        assertEq(usdc.balanceOf(keeper), 5e6);
        // Bad debt is covered first, then the bounty.
        assertEq(market.insurance(), ins0 - debt - 5e6);
    }

    function test_UnderwaterNoBountyWhenInsuranceShort() public {
        _openLong(dave, 2500e6, 100e18);
        uint256 m0 = market.margin(dave);
        // A loss 0.2 USDC beyond margin, against about 1.2 USDC of insurance.
        adapter.setPrice(100e18 - (m0 + 0.2e6) * 1e10);
        uint256 ins0 = market.insurance();
        assertGt(ins0, 0.2e6);
        assertLt(ins0 - 0.2e6, 5e6);

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.fee, 0);
        assertEq(r.bounty, 0);
        assertEq(r.insuranceBounty, 0);
        assertEq(usdc.balanceOf(keeper), 0);
        // Insurance only paid the bad debt; it never goes below zero for a bounty.
        assertEq(market.insurance(), ins0 - 0.2e6);
    }

    /// The fee a liquidation would charge: 1% of the closed notional at the mark, rounded up.
    function _feeDue(int256 sizeClosed, uint256 mark) internal pure returns (uint256) {
        return Math.mulDiv(_notional(sizeClosed, mark), 100, BPS, Math.Rounding.Ceil);
    }

    /// A dust position under water earns the caller only the fee that was due, 1% of its
    /// notional at the mark, not the full 5 USDC.
    function test_UnderwaterBountyIsOnePercentForDust() public {
        _growInsurance(50e6);
        _openLong(dave, 5e6, 0.2e18); // 20 USDC of notional
        adapter.setPrice(70e18); // a 6 USDC loss against about 4.99 of margin
        uint256 ins0 = market.insurance();
        uint256 debt0 = market.badDebt();

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.fee, 0);
        assertEq(r.sizeClosed, 0.2e18);
        assertEq(r.insuranceBounty, 0.14e6); // 1% of 14 USDC
        assertEq(r.bounty, 0.14e6);
        assertEq(usdc.balanceOf(keeper), 0.14e6);
        assertEq(market.insurance(), ins0 - (market.badDebt() - debt0) - 0.14e6);
    }

    /// For any underwater position the bounty is the lower of 5 USDC and the fee that was due,
    /// paid only when insurance holds it after the bad debt; never more than either.
    function testFuzz_UnderwaterBountyBound(uint256 sizeSeed, uint256 dropBps) public {
        _growInsurance(20e6);
        uint256 size = bound(sizeSeed, 0.11e18, 300e18);
        // Margin of 30% of notional: a 40% to 70% drop always puts the account under water.
        uint256 deposit = Math.mulDiv(size, 100e18, 1e30) * 3 / 10 + 1;
        _openLong(dave, deposit, size);
        uint256 mark = Math.mulDiv(100e18, BPS - bound(dropBps, 4000, 7000), BPS);
        adapter.setPrice(mark);
        uint256 ins0 = market.insurance();
        uint256 debt0 = market.badDebt();

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.fee, 0);
        assertEq(r.sizeLeft, 0);
        uint256 cap = Math.min(5e6, _feeDue(r.sizeClosed, mark));
        uint256 left = ins0 - Math.min(market.badDebt() - debt0, ins0);
        assertEq(r.insuranceBounty, left >= cap ? cap : 0);
        assertEq(r.bounty, r.insuranceBounty);
        assertLe(r.bounty, 5e6);
        assertLe(r.bounty, _feeDue(r.sizeClosed, mark));
    }

    // ---------------------------------------------------------------- price

    function test_LongFillsAtLowerOfMarkAndReference() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setMark(83e18);
        adapter.setRef(true, 82e18);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 82e18);
        assertEq(r.realizedPnl, MarketMath.pnl(r.sizeClosed, 100e18, 82e18));
        // The cut allows for the worse fill, so the account still ends above maintenance.
        assertGt(r.sizeLeft, 0);
        (int256 eq1, uint256 maint1) = _healthOf(market, dave);
        assertGe(eq1, int256(maint1));
    }

    function test_ShortFillsAtHigherOfMarkAndReference() public {
        _openShort(dave, 2500e6, 100e18);
        adapter.setMark(117e18);
        adapter.setRef(true, 118e18);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 118e18);
        assertEq(r.realizedPnl, MarketMath.pnl(r.sizeClosed, 100e18, 118e18));
    }

    function test_BetterReferenceStillFillsAtMark() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setMark(83e18);
        adapter.setRef(true, 84e18);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 83e18);
    }

    /// An account in profit at the mark, made liquidatable by funding.
    function _profitableButLiquidatable() internal {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(102e18);
        vm.warp(block.timestamp + 96 days);
        assertTrue(market.isLiquidatable(dave));
        assertGt(market.equity(dave), 0);
    }

    function test_ProfitPaidWhenReferenceReadable() public {
        _profitableButLiquidatable();
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 102e18);
        assertGt(r.realizedPnl, 0);
        assertEq(r.profitPaid, uint256(r.realizedPnl));
    }

    function test_UnreadableReferenceFillsAtMarkAndClampsProfit() public {
        _profitableButLiquidatable();
        adapter.setRef(false, 0);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 102e18);
        assertEq(r.realizedPnl, 0);
        assertEq(r.profitPaid, 0);
        // Without the profit the partial cut is not enough, so the same call closes the rest.
        assertEq(r.sizeLeft, 0);
        assertEq(_size(market, dave), 0);
    }

    function test_UnreadableReferenceRealizesLoss() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setMark(83e18);
        adapter.setRef(false, 0);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertEq(r.price, 83e18);
        assertEq(r.realizedPnl, MarketMath.pnl(r.sizeClosed, 100e18, 83e18));
    }

    // --------------------------------------------------------------- status

    function test_PausedReverts() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        adapter.setStatus(PriceStatus.Paused);
        assertFalse(market.isLiquidatable(dave));
        vm.expectRevert(IPerpMarket.LiquidationsPaused.selector);
        _liquidate(dave, keeper);
    }

    function test_CloseOnlyRuns() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        adapter.setStatus(PriceStatus.CloseOnly);
        adapter.setBand(false);
        assertTrue(market.isLiquidatable(dave));
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertGt(r.sizeClosed, 0);
    }

    /// In CloseOnly a liquidation realizes no profit on the cut, exactly as the trader's own
    /// close would not.
    function test_CloseOnlyLiquidationClampsProfit() public {
        _openLong(dave, 2500e6, 100e18);
        vm.warp(block.timestamp + 100 days);
        adapter.setPrice(102e18);
        assertTrue(market.isLiquidatable(dave));

        uint256 snap = vm.snapshotState();
        IPerpMarket.LiquidationResult memory live = _liquidate(dave, keeper);
        assertGt(live.realizedPnl, 0);
        vm.revertToState(snap);

        adapter.setStatus(PriceStatus.CloseOnly);
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        // Without the profit the cut can only be larger.
        assertGe(r.sizeClosed, live.sizeClosed);
        assertEq(r.realizedPnl, 0);
        assertEq(r.profitPaid, 0);
    }

    /// A liquidation also reports the position change, so an indexer follows one event for
    /// size and entry.
    function test_EmitsPositionChanged() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        uint256 entry = _entry(market, dave);
        uint256 snap = vm.snapshotState();
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        vm.revertToState(snap);

        vm.expectEmit(address(market));
        emit IPerpMarket.PositionChanged(
            dave, -r.sizeClosed, r.sizeLeft, entry, r.price, r.realizedPnl, 0, 0
        );
        _liquidate(dave, keeper);
    }

    // ------------------------------------------------------------------ fee

    function test_BountyCappedRestToInsurance() public {
        _lp(market, makeAddr("whale"), 900_000e6);
        address erin = makeAddr("erin");
        _openLong(erin, 20_000e6, 500e18);
        adapter.setPrice(62e18);
        uint256 ins0 = market.insurance();

        IPerpMarket.LiquidationResult memory r = _liquidate(erin, keeper);
        assertGt(r.sizeLeft, 0);
        assertGt(r.fee, 200e6);
        assertEq(r.bounty, 100e6);
        assertEq(usdc.balanceOf(keeper), 100e6);
        assertEq(market.insurance(), ins0 + r.fee - 100e6);
    }

    /// The insurance share of a liquidation fee is credited even above the 5% target.
    function test_InsuranceShareNotLimitedByTarget() public {
        _growInsurance(20e6);
        _close(market, alice);
        _close(market, bob);
        _openLong(dave, 5e6, 0.2e18);
        adapter.setPrice(80e18);
        uint256 ins0 = market.insurance();
        assertGt(ins0, market.insuranceTarget());

        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        assertGt(r.fee - r.bounty, 0);
        assertEq(market.insurance(), ins0 + r.fee - r.bounty);
    }

    /// Losses beyond margin go to insurance, then the creator stake, then liquidity.
    function test_ShortfallUsesInsuranceThenStakeThenLiquidity() public {
        _openLong(dave, 9000e6, 300e18);
        adapter.setPrice(50e18); // 15,000 of loss against about 8,960 of margin

        uint256 m0 = market.margin(dave);
        uint256 ins0 = market.insurance();
        uint256 v0 = market.creatorStake() + market.lpAssets();
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);

        assertEq(r.fee, 0);
        assertEq(r.bounty, 0);
        assertEq(market.insurance(), 0);
        assertEq(market.creatorStake(), 0);
        assertEq(market.lpAssets(), v0 + m0 + ins0);
    }

    // ------------------------------------------------------------- haircut

    /// A partial cut whose profit is paid under a haircut can leave the account below
    /// maintenance. The liquidation must then close in full with a single payout at the ratio
    /// from before the call, as a close of the whole position would. A cut followed by a
    /// second payout for the rest pays the second part at a better ratio, because the first
    /// payout lowers claims by more than it lowers backing, and so overpays the winner.
    function test_HaircutProfitPaidOnceAtPreCallRatio() public {
        address erin = makeAddr("erin");
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        _stake(m, 5000e6);
        // dave long 10 at 100; erin long 300 at 10; bob short 300 at 100.
        _deposit(m, dave, 320e6);
        _buy(m, dave, 10e18);
        adapter.setPrice(10e18);
        _deposit(m, erin, 50_000e6);
        _buy(m, erin, 300e18);
        adapter.setPrice(100e18);
        _deposit(m, bob, 10_000e6);
        _sell(m, bob, 300e18);
        // Funding drains dave's margin to zero.
        vm.warp(block.timestamp + 1700 hours);
        m.settleFunding(erin);
        m.settleFunding(bob);
        m.settleFunding(dave);
        assertEq(m.margin(dave), 0);

        // At 109 dave's only equity is 90 of profit, under 109 of maintenance; a close fills
        // at 108. Winners' claims are about five times what can pay them.
        adapter.setMark(109e18);
        adapter.setRef(true, 108e18);
        uint256 b = m.creatorStake() + m.lpAssets() + m.insurance();
        uint256 c = m.traderClaims();
        assertGt(c, 5 * b);
        assertEq(m.equity(dave), 90e6);
        assertTrue(m.isLiquidatable(dave));
        // Before the haircut is counted, a partial cut would be enough.
        uint256 n = _notional(10e18, 109e18);
        uint256 cost = 100 + MarketMath.slippageBps(109e18, 108e18);
        assertLt(MarketMath.liquidationCut(90e6, n, 1500, cost), n);

        vm.prank(keeper);
        IPerpMarket.LiquidationResult memory r = m.liquidate(dave);

        // Never more than backing / claims from before the call, and exactly one payout at it.
        assertLe(r.profitPaid * c, uint256(r.realizedPnl) * b, "winner overpaid");
        assertEq(r.profitPaid, MarketMath.haircutPayout(80e6, b, c), "not one payout");
        assertEq(r.sizeClosed, 10e18);
        assertEq(r.sizeLeft, 0);
        assertEq(r.realizedPnl, 80e6);
    }

    // -------------------------------------------------------------- callers

    function test_AnyoneCanLiquidate() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        address[4] memory callers = [keeper, backer, creator, dave];
        uint256 snap = vm.snapshotState();
        for (uint256 i; i < callers.length; ++i) {
            uint256 before = usdc.balanceOf(callers[i]);
            IPerpMarket.LiquidationResult memory r = _liquidate(dave, callers[i]);
            assertGt(r.bounty, 0);
            assertEq(usdc.balanceOf(callers[i]), before + r.bounty);
            vm.revertToState(snap);
        }
    }

    function test_EmitsLiquidated() public {
        _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(83e18);
        uint256 snap = vm.snapshotState();
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        vm.revertToState(snap);

        vm.expectEmit(true, true, false, true, address(market));
        emit IPerpMarket.Liquidated(
            dave,
            keeper,
            r.sizeClosed,
            r.sizeLeft,
            r.price,
            r.realizedPnl,
            r.fee,
            r.bounty,
            r.insuranceBounty
        );
        _liquidate(dave, keeper);
    }

    // ------------------------------------------------------- vs. own close

    /// A liquidation never leaves the trader worse off than closing the same size themselves
    /// at the same moment, plus the liquidation fee.
    function testFuzz_NeverWorseThanClosingYourself(
        uint256 price,
        uint256 refBps,
        bool refAbove,
        bool refOk,
        bool short
    ) public {
        if (short) _openShort(dave, 2500e6, 100e18);
        else _openLong(dave, 2500e6, 100e18);
        uint256 mark = short ? bound(price, 111e18, 140e18) : bound(price, 60e18, 89e18);
        uint256 off = Math.mulDiv(mark, bound(refBps, 0, 300), BPS);
        adapter.setMark(mark);
        adapter.setRef(refOk, refAbove ? mark + off : mark - off);
        if (!market.isLiquidatable(dave)) return;

        uint256 snap = vm.snapshotState();
        IPerpMarket.LiquidationResult memory r = _liquidate(dave, keeper);
        uint256 afterLiquidation = market.margin(dave);
        vm.revertToState(snap);

        vm.prank(dave);
        try market.trade(-r.sizeClosed, r.sizeClosed > 0 ? 0 : type(uint256).max) returns (
            IPerpMarket.TradeResult memory c
        ) {
            assertEq(c.fillPrice, r.price, "different fill");
            assertEq(c.realizedPnl, r.realizedPnl, "different pnl");
            assertEq(c.profitPaid, r.profitPaid, "different payout");
            assertGe(afterLiquidation + r.fee, market.margin(dave), "worse than own close");
        } catch {}
    }

    // ------------------------------------------------------- view agreement

    function testFuzz_IsLiquidatableMatchesLiquidate(uint256 price, uint256 secs, bool short)
        public
    {
        if (short) _openShort(dave, 2500e6, 100e18);
        else _openLong(dave, 2500e6, 100e18);
        adapter.setPrice(bound(price, 50e18, 150e18));
        vm.warp(block.timestamp + bound(secs, 0, 120 days));

        bool expected = market.isLiquidatable(dave);
        vm.prank(keeper);
        try market.liquidate(dave) {
            assertTrue(expected, "liquidated while the view said healthy");
        } catch (bytes memory err) {
            assertFalse(expected, "view said liquidatable but liquidation reverted");
            assertEq(bytes4(err), IPerpMarket.AccountHealthy.selector);
        }
    }

    // ----------------------------------------------------------- reentrancy

    function test_LiquidationCannotBeReentered() public {
        MockReentrantUSDC r = new MockReentrantUSDC();
        PerpMarket m = new PerpMarket(
            IERC20(address(r)),
            IPriceAdapter(address(adapter)),
            MarketTiers.Tier.Standard,
            MAX_OI,
            creator,
            treasury
        );
        r.mint(creator, 5000e6);
        r.mint(backer, 100_000e6);
        r.mint(dave, 2500e6);
        vm.prank(creator);
        r.approve(address(m), type(uint256).max);
        vm.prank(backer);
        r.approve(address(m), type(uint256).max);
        vm.prank(dave);
        r.approve(address(m), type(uint256).max);
        vm.prank(creator);
        m.depositCreatorStake(5000e6);
        vm.prank(backer);
        m.depositLiquidity(100_000e6);
        vm.startPrank(dave);
        m.depositMargin(2500e6);
        m.trade(100e18, type(uint256).max);
        vm.stopPrank();
        adapter.setPrice(83e18);

        // The bounty transfer calls back into liquidate.
        r.arm(address(m), abi.encodeCall(m.liquidate, (dave)));
        vm.prank(keeper);
        IPerpMarket.LiquidationResult memory res = m.liquidate(dave);
        assertGt(res.bounty, 0);
        assertFalse(r.lastCallSucceeded());
        assertEq(
            r.lastRevertData(),
            abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector)
        );
    }
}
