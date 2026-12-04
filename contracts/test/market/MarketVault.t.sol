// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {PerpMarketTestBase} from "./PerpMarket.t.sol";

/// @dev Base state: Standard tier, 5,000 USDC creator stake, 95,000 USDC of liquidity from
///      `backer`, three traders with 20,000 USDC of margin each, price 100.
contract MarketVaultTest is PerpMarketTestBase {
    uint256 internal constant STAKE = 5000e6;
    uint256 internal constant LIQUIDITY = 95_000e6;

    address internal zed = makeAddr("zed");

    function _request(PerpMarket m, address lp, uint256 shares) internal {
        vm.prank(lp);
        m.requestWithdrawal(shares);
    }

    function _withdraw(PerpMarket m, address lp) internal returns (uint256) {
        vm.prank(lp);
        return m.withdrawLiquidity();
    }

    // ------------------------------------------------------------- setup

    function test_ConstantsAndSeed() public view {
        assertEq(market.WITHDRAWAL_COOLDOWN(), 24 hours);
        assertEq(market.WITHDRAWAL_WINDOW(), 48 hours);
        assertEq(market.INSURANCE_TARGET_BPS(), 500);
        assertEq(market.treasury(), treasury);
        assertEq(market.minCreatorStake(), STAKE);
        assertEq(market.creatorStake(), STAKE);
        assertEq(market.lpAssets(), LIQUIDITY);
        assertEq(market.totalShares(), LIQUIDITY);
        assertEq(market.sharesOf(backer), LIQUIDITY);
        assertEq(market.backing(), STAKE + LIQUIDITY);
        assertTrue(market.isBacker(backer));
    }

    // ------------------------------------------------------ creator stake

    function test_OnlyCreatorStakes() public {
        _fund(market, alice, 1e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.NotCreator.selector, alice));
        vm.prank(alice);
        market.depositCreatorStake(1e6);
    }

    function test_OpensNeedMinimumCreatorStake() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        _stake(m, 4999e6);
        _lp(m, backer, 50_000e6);
        _deposit(m, alice, 10_000e6);
        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.CreatorStakeBelowMinimum.selector, 4999e6, STAKE)
        );
        _buy(m, alice, 10e18);
        _stake(m, 1e6);
        _buy(m, alice, 10e18);
    }

    function test_OpensStopWhenLossesTakeStakeBelowMinimumButClosesWork() public {
        _buy(market, alice, 10e18);
        _buy(market, bob, 10e18);
        adapter.setPrice(150e18);
        _close(market, alice); // 500 USDC profit, paid from the stake first
        uint256 stake = market.creatorStake();
        assertLt(stake, STAKE);

        vm.expectRevert(
            abi.encodeWithSelector(IPerpMarket.CreatorStakeBelowMinimum.selector, stake, STAKE)
        );
        _buy(market, carol, 10e18);
        _close(market, bob);
        assertEq(market.longSize(), 0);
    }

    function test_StakeLockedWhileOpenInterest() public {
        vm.prank(creator);
        market.requestStakeWithdrawal(1000e6);
        _buy(market, alice, 10e18);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        vm.expectRevert(IMarketVault.OpenInterestNotZero.selector);
        vm.prank(creator);
        market.withdrawCreatorStake();

        _close(market, alice);
        uint256 before = usdc.balanceOf(creator);
        vm.prank(creator);
        market.withdrawCreatorStake();
        assertEq(usdc.balanceOf(creator), before + 1000e6);
    }

    function test_StakeWithdrawalCooldownAndWindow() public {
        vm.prank(creator);
        market.requestStakeWithdrawal(1000e6);
        (, uint256 availableAt) = market.stakeWithdrawalRequest();
        assertEq(availableAt, vm.getBlockTimestamp() + 24 hours);

        vm.warp(availableAt - 1);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketVault.WithdrawalNotReady.selector, availableAt)
        );
        vm.prank(creator);
        market.withdrawCreatorStake();

        vm.warp(availableAt + 48 hours + 1);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketVault.WithdrawalExpired.selector, availableAt + 48 hours)
        );
        vm.prank(creator);
        market.withdrawCreatorStake();
    }

    function test_StakeWithdrawalCannotExceedStake() public {
        vm.expectRevert(
            abi.encodeWithSelector(IMarketVault.InsufficientStake.selector, STAKE + 1, STAKE)
        );
        vm.prank(creator);
        market.requestStakeWithdrawal(STAKE + 1);
    }

    // -------------------------------------------------------- LP deposits

    function test_SecondDepositAtNav() public {
        assertEq(_lp(market, zed, 1000e6), 1000e6);
        assertEq(market.sharesOf(zed), 1000e6);
        assertEq(market.lpAssets(), LIQUIDITY + 1000e6);
    }

    function test_DepositsNeedLivePriceAndReference() public {
        _fund(market, zed, 100e6);
        adapter.setStatus(PriceStatus.CloseOnly);
        vm.expectRevert(IMarketVault.DepositsPaused.selector);
        vm.prank(zed);
        market.depositLiquidity(100e6);

        adapter.setStatus(PriceStatus.Live);
        adapter.setRef(false, 0);
        vm.expectRevert(IMarketVault.DepositsPaused.selector);
        vm.prank(zed);
        market.depositLiquidity(100e6);
    }

    function test_LiquidityProviderCannotTrade() public {
        _lp(market, zed, 100e6);
        _fund(market, zed, 100e6);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.SelfTrade.selector, zed));
        vm.prank(zed);
        market.depositMargin(100e6);
    }

    // -------------------------------------------------------- LP withdrawals

    function test_WithdrawAfterCooldown() public {
        _request(market, backer, 10_000e6);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        uint256 before = usdc.balanceOf(backer);
        assertEq(_withdraw(market, backer), 10_000e6);
        assertEq(usdc.balanceOf(backer), before + 10_000e6);
        assertEq(market.sharesOf(backer), LIQUIDITY - 10_000e6);
        assertEq(market.lpAssets(), LIQUIDITY - 10_000e6);
        (uint256 left,) = market.withdrawalRequest(backer);
        assertEq(left, 0);
    }

    function test_WithdrawalCooldownAndWindow() public {
        _request(market, backer, 10_000e6);
        (, uint256 availableAt) = market.withdrawalRequest(backer);
        vm.warp(availableAt - 1);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketVault.WithdrawalNotReady.selector, availableAt)
        );
        _withdraw(market, backer);
        vm.warp(availableAt + 48 hours + 1);
        vm.expectRevert(
            abi.encodeWithSelector(IMarketVault.WithdrawalExpired.selector, availableAt + 48 hours)
        );
        _withdraw(market, backer);
    }

    function test_NoRequestNoWithdrawal() public {
        vm.expectRevert(IMarketVault.NoWithdrawalRequest.selector);
        _withdraw(market, zed);
    }

    function test_RequestAboveSharesReverts() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IMarketVault.InsufficientShares.selector, LIQUIDITY + 1, LIQUIDITY
            )
        );
        _request(market, backer, LIQUIDITY + 1);
    }

    /// Shares keep bearing losses during the cooldown: a winner paid after the request lowers
    /// what the withdrawal pays.
    function test_SharesBearLossesDuringCooldown() public {
        _request(market, backer, LIQUIDITY);
        _buy(market, alice, 500e18);
        adapter.setPrice(120e18);
        _close(market, alice); // 10,000 USDC profit: the stake first, then liquidity
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        uint256 paid = _withdraw(market, backer);
        assertLt(paid, LIQUIDITY);
        assertEq(market.lpAssets(), 0);
    }

    function test_WithdrawalNavIgnoresUnrealizedTraderLosses() public {
        _buy(market, alice, 100e18);
        adapter.setPrice(80e18); // traders are 2,000 USDC down
        assertEq(market.navForWithdrawal(), market.lpAssets());
        assertGt(market.navForDeposit(), market.lpAssets());
    }

    function test_WithdrawalNavCountsTraderProfitsBeyondTheStake() public {
        _buy(market, alice, 500e18);
        adapter.setPrice(120e18); // traders are 10,000 USDC up
        uint256 expected = market.lpAssets() - (10_000e6 - market.creatorStake());
        assertEq(market.navForWithdrawal(), expected);
    }

    /// Depositing and valuing the shares at the same moment never shows a profit, whichever
    /// way the mark lags the reference.
    function testFuzz_DepositThenWithdrawNeverProfits(
        uint256 refOffsetBps,
        bool refAbove,
        uint256 amount,
        bool long
    ) public {
        if (long) _buy(market, alice, 200e18);
        else _sell(market, alice, 200e18);
        refOffsetBps = bound(refOffsetBps, 0, 200);
        uint256 off = Math.mulDiv(100e18, refOffsetBps, 10_000);
        adapter.setRef(true, refAbove ? 100e18 + off : 100e18 - off);
        amount = bound(amount, 1e6, 1_000_000e6);

        uint256 shares = _lp(market, zed, amount);
        uint256 value = Math.mulDiv(shares, market.navForWithdrawal(), market.totalShares());
        assertLe(value, amount);
    }

    function test_WithdrawalCappedByCapitalBackingSkew() public {
        _buy(market, alice, 500e18); // 50,000 USDC of skew needs 50,000 USDC of backing
        _request(market, backer, LIQUIDITY);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        uint256 free = market.freeCapital();
        assertEq(free, market.backing() - 50_000e6);

        assertEq(_withdraw(market, backer), free);
        (uint256 left,) = market.withdrawalRequest(backer);
        assertGt(left, 0);
        assertEq(market.freeCapital(), 0);
        vm.expectRevert(IMarketVault.NoFreeCapital.selector);
        _withdraw(market, backer);
    }

    /// When the last shares leave at a NAV below the liquidity they held, the remainder goes
    /// to insurance as backing for the open claims instead of passing to the next depositor.
    function test_LastExitMovesRemainderToInsurance() public {
        _buy(market, alice, 200e18);
        adapter.setPrice(150e18);
        _sell(market, bob, 200e18);
        adapter.setPrice(125e18); // both in profit: 5,000 USDC each, no skew
        _request(market, backer, LIQUIDITY);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        adapter.setPrice(125e18);

        uint256 lp0 = market.lpAssets();
        uint256 stake0 = market.creatorStake();
        uint256 ins0 = market.insurance();
        uint256 paid = market.navForWithdrawal();
        assertLt(paid, lp0);
        vm.expectEmit(address(market));
        emit IMarketVault.LiquidityRemainderToInsurance(lp0 - paid);
        assertEq(_withdraw(market, backer), paid);
        assertEq(market.totalShares(), 0);
        assertEq(market.lpAssets(), 0);
        assertEq(market.insurance(), ins0 + lp0 - paid);
        assertEq(market.creatorStake(), stake0);
    }

    // --------------------------------------------------- fees and insurance

    function test_FeeClaims() public {
        _buy(market, alice, 10e18);
        uint256 t0 = usdc.balanceOf(treasury);
        vm.prank(carol); // anyone may trigger it; it always pays the treasury
        market.claimTreasury();
        assertEq(usdc.balanceOf(treasury), t0 + 120_000);
        assertEq(market.treasuryOwed(), 0);
        vm.expectRevert(IMarketVault.ZeroAmount.selector);
        market.claimTreasury();

        uint256 c0 = usdc.balanceOf(creator);
        market.claimCreatorFees();
        assertEq(usdc.balanceOf(creator), c0 + 60_000);
        assertEq(market.creatorFeesOwed(), 0);
    }

    function test_InsuranceTargetIsFivePercentOfOpenInterest() public {
        _buy(market, alice, 100e18);
        _sell(market, bob, 60e18);
        // 10,000 long + 6,000 short = 16,000 USDC of open interest.
        assertEq(market.insuranceTarget(), 800e6);
    }

    function test_InsuranceShareGoesToVaultAboveTarget() public {
        _buy(market, alice, 100e18);
        uint256 ins = market.insurance();
        assertEq(ins, 1_200_000);
        uint256 backing0 = market.backing();
        IPerpMarket.TradeResult memory r = _close(market, alice);
        // Open interest is now zero, so the target is zero: the insurance share goes to the
        // vault.
        assertEq(market.insurance(), ins);
        assertEq(market.backing(), backing0 + r.tradingFee * 7000 / 10_000);
    }

    // ------------------------------------------------------- loss order

    function test_WinnerPaidFromStakeFirst() public {
        _buy(market, alice, 10e18);
        adapter.setPrice(110e18);
        uint256 stake0 = market.creatorStake();
        uint256 lp0 = market.lpAssets();
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.profitPaid, 100e6);
        assertGe(market.lpAssets(), lp0);
        assertLe(market.creatorStake(), stake0 - 100e6 + r.tradingFee);
    }

    function test_WinnerPaidFromLiquidityOnceStakeIsGone() public {
        _buy(market, alice, 500e18);
        adapter.setPrice(120e18);
        uint256 stake0 = market.creatorStake();
        uint256 lp0 = market.lpAssets();
        IPerpMarket.TradeResult memory r = _close(market, alice);
        assertEq(r.profitPaid, 10_000e6);
        assertEq(market.creatorStake(), 0);
        assertLt(market.lpAssets(), lp0);
        assertLe(lp0 - market.lpAssets(), 10_000e6 - stake0);
    }

    function test_InsurancePaysWinnersAfterTheVaultThenHaircut() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        address ivan = makeAddr("ivan");
        _stake(m, STAKE);
        _deposit(m, ivan, 6000e6);
        _buy(m, ivan, 50e18); // 5,000 USDC, the whole skew cap: 1x
        adapter.setPrice(300e18); // 10,000 USDC owed
        uint256 b = m.creatorStake() + m.lpAssets() + m.insurance();
        assertGt(m.insurance(), 0);
        assertEq(m.traderClaims(), 10_000e6);
        assertEq(m.haircutRatio(), Math.mulDiv(b, 1e18, 10_000e6));

        vm.expectEmit(true, false, false, true, address(m));
        emit IMarketVault.HaircutApplied(ivan, 10_000e6, b);
        IPerpMarket.TradeResult memory r = _close(m, ivan);
        assertEq(r.realizedPnl, 10_000e6);
        assertEq(r.profitPaid, b);
        assertEq(m.insurance(), 0);
        assertEq(m.lpAssets(), 0);
        assertLe(m.creatorStake(), r.tradingFee);
    }

    function test_WinnersShareTheHaircutAlike() public {
        PerpMarket m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        address ivan = makeAddr("ivan");
        address judy = makeAddr("judy");
        _stake(m, STAKE);
        _deposit(m, ivan, 6000e6);
        _deposit(m, judy, 6000e6);
        _buy(m, ivan, 25e18);
        _buy(m, judy, 25e18);
        adapter.setPrice(300e18); // each is owed 5,000 USDC against about 5,000 of backing

        IPerpMarket.TradeResult memory r1 = _close(m, ivan);
        IPerpMarket.TradeResult memory r2 = _close(m, judy);
        assertLt(r1.profitPaid, 5000e6);
        assertGe(r2.profitPaid, r1.profitPaid);
        assertLe(r2.profitPaid - r1.profitPaid, r1.tradingFee + 1);
    }

    function test_HaircutRatioIsOneWhenBacked() public view {
        assertEq(market.haircutRatio(), 1e18);
        assertEq(market.traderClaims(), 0);
    }

    /// Bad debt is covered by insurance first, then the creator stake makes liquidity
    /// providers whole, so they end up as if the loser had paid in full.
    function test_BadDebtUsesInsuranceThenStakeBeforeLiquidity() public {
        address dave = makeAddr("dave");
        _deposit(market, dave, 2500e6);
        _buy(market, dave, 100e18);
        adapter.setPrice(50e18); // 5,000 USDC loss against about 2,491 of margin

        uint256 margin0 = market.margin(dave);
        uint256 ins0 = market.insurance();
        uint256 stake0 = market.creatorStake();
        uint256 lp0 = market.lpAssets();
        uint256 v0 = stake0 + lp0;
        uint256 debt0 = market.badDebt();
        _close(market, dave);

        assertEq(market.badDebt(), debt0 + 5000e6 - margin0);
        assertEq(market.insurance(), 0);
        // Liquidity gets its full share of the 5,000 USDC loss, as if it had been paid.
        assertApproxEqAbs(market.lpAssets() - lp0, Math.mulDiv(5000e6, lp0, v0), 3);
        // The vault as a whole only gained what was actually received.
        assertEq(market.creatorStake() + market.lpAssets(), v0 + margin0 + ins0);
    }

    function test_BadDebtBeyondTheStakeFallsOnLiquidity() public {
        address dave = makeAddr("dave");
        _deposit(market, dave, 9000e6);
        _buy(market, dave, 300e18);
        adapter.setPrice(50e18); // 15,000 USDC loss against about 8,960 of margin

        uint256 margin0 = market.margin(dave);
        uint256 ins0 = market.insurance();
        uint256 v0 = market.creatorStake() + market.lpAssets();
        _close(market, dave);

        assertEq(market.creatorStake(), 0);
        assertEq(market.lpAssets(), v0 + margin0 + ins0);
    }

    // -------------------------------------------------- wiped liquidity

    event SharesWrittenOff(uint256 shares);

    /// A small market whose liquidity a winner wipes out: 5,000 USDC of stake and 1,000 of
    /// liquidity from `backer`, which then asks to redeem everything. Dave and frank go long,
    /// erin short; the price triples and dave closes, and the haircut empties stake, liquidity
    /// and insurance (his fee then refills only the stake). The 1,000 shares stay outstanding,
    /// with frank's and erin's positions still open.
    function _wiped() internal returns (PerpMarket m) {
        m = _newMarket(MarketTiers.Tier.Standard, MAX_OI);
        _stake(m, STAKE);
        _lp(m, backer, 1000e6);
        vm.prank(backer);
        m.requestWithdrawal(1000e6);
        address dave = makeAddr("dave");
        address erin = makeAddr("erin");
        address frank = makeAddr("frank");
        _deposit(m, dave, 10_000e6);
        _deposit(m, erin, 3000e6);
        _deposit(m, frank, 1000e6);
        _buy(m, dave, 50e18);
        _sell(m, erin, 10e18);
        _buy(m, frank, 5e18);
        adapter.setPrice(300e18);
        _close(m, dave);
        assertEq(m.lpAssets(), 0);
        assertEq(m.totalShares(), 1000e6);
        assertEq(m.navForDeposit(), 0);
    }

    /// The first deposit after the wipe does not revert: the old shares are written off and
    /// the depositor's shares are worth exactly what it put in.
    function test_DepositAfterLiquidityWipedGetsItsFullValue() public {
        PerpMarket m = _wiped();
        _fund(m, zed, 700e6);
        vm.expectEmit(address(m));
        emit SharesWrittenOff(1000e6);
        vm.prank(zed);
        uint256 shares = m.depositLiquidity(700e6);

        assertEq(shares, 700e6);
        assertEq(m.sharesOf(zed), 700e6);
        assertEq(m.totalShares(), 700e6);
        assertEq(m.sharesOf(backer), 0);
        assertEq(m.lpAssets(), 700e6);
        // The traders' open positions are a net loss, so the new shares redeem at exactly
        // what was put in.
        assertEq(Math.mulDiv(shares, m.navForWithdrawal(), m.totalShares()), 700e6);

        // A second depositor is priced against the new shares alone: it can never redeem
        // more than it paid.
        uint256 more = _lp(m, bob, 300e6);
        assertLe(Math.mulDiv(more, m.navForWithdrawal(), m.totalShares()), 300e6);
        assertEq(m.totalShares(), 700e6 + more);
    }

    /// A written-off holder can neither redeem its old request nor ask for a new one.
    function test_WrittenOffSharesCannotBeRedeemed() public {
        PerpMarket m = _wiped();
        _lp(m, zed, 700e6);
        vm.warp(block.timestamp + m.WITHDRAWAL_COOLDOWN());
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.InsufficientShares.selector, 1000e6, 0));
        _withdraw(m, backer);
        vm.expectRevert(abi.encodeWithSelector(IMarketVault.InsufficientShares.selector, 1, 0));
        _request(m, backer, 1);
        assertEq(m.lpAssets(), 700e6);
        assertEq(m.sharesOf(zed), 700e6);
    }

    /// A written-off holder that deposits again starts fresh: only its new shares, and its
    /// old matured request is gone, so it cannot skip the cooldown on the new ones.
    function test_WrittenOffHolderStartsFresh() public {
        PerpMarket m = _wiped();
        vm.warp(block.timestamp + m.WITHDRAWAL_COOLDOWN());
        assertEq(_lp(m, backer, 2000e6), 2000e6);
        assertEq(m.sharesOf(backer), 2000e6);
        (uint256 requested, uint256 availableAt) = m.withdrawalRequest(backer);
        assertEq(requested, 0);
        assertEq(availableAt, 0);
        vm.expectRevert(IMarketVault.NoWithdrawalRequest.selector);
        _withdraw(m, backer);
    }

    /// Before anyone deposits again, holders of the wiped shares can still burn them for
    /// nothing, as before.
    function test_WipedSharesBurnForNothingBeforeANewDeposit() public {
        PerpMarket m = _wiped();
        vm.warp(block.timestamp + m.WITHDRAWAL_COOLDOWN());
        assertEq(_withdraw(m, backer), 0);
        assertEq(m.totalShares(), 0);
        assertEq(m.sharesOf(backer), 0);
    }
}
