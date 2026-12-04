// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {PerpMarketTestBase} from "./PerpMarket.t.sol";

/// @dev Base state: Standard tier, 100,000 USDC of backing, three traders with 20,000 USDC of
///      margin each, price 100.
contract WindDownTest is PerpMarketTestBase {
    uint256 internal constant PERIOD = 7 days;

    address internal keeper = makeAddr("keeper");

    event WindDownStarted(uint256 startedAt, uint256 closeExpiredOpensAt);
    event PositionChanged(
        address indexed account,
        int256 sizeDelta,
        int256 newSize,
        uint256 entryPrice,
        uint256 fillPrice,
        int256 realizedPnl,
        uint256 tradingFee,
        uint256 skewFee
    );
    event PositionExpired(address indexed account, address indexed caller);

    function _startWindDown() internal {
        vm.prank(creator);
        market.startWindDown();
    }

    function _closeExpired(address account, address caller) internal {
        vm.prank(caller);
        market.closeExpired(account);
    }

    // ------------------------------------------------------------- start

    function test_StartWindDownSetsTimes() public {
        assertEq(market.windDownStartedAt(), 0);
        assertEq(market.closeExpiredOpensAt(), 0);
        uint256 t = block.timestamp;
        vm.expectEmit(address(market));
        emit WindDownStarted(t, t + PERIOD);
        _startWindDown();
        assertEq(market.windDownStartedAt(), t);
        assertEq(market.closeExpiredOpensAt(), t + PERIOD);
    }

    function test_OnlyCreatorStartsWindDown() public {
        address[4] memory others = [alice, backer, treasury, keeper];
        for (uint256 i; i < 4; ++i) {
            vm.expectRevert(abi.encodeWithSelector(IMarketVault.NotCreator.selector, others[i]));
            vm.prank(others[i]);
            market.startWindDown();
        }
        assertEq(market.windDownStartedAt(), 0);
    }

    /// Once started it stays started: a second call reverts, at once or later, and the start
    /// time never moves.
    function test_WindDownStartsOnlyOnce() public {
        _startWindDown();
        uint256 t = block.timestamp;
        vm.expectRevert(IMarketVault.WindDownAlreadyStarted.selector);
        _startWindDown();
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(IMarketVault.WindDownAlreadyStarted.selector);
        _startWindDown();
        assertEq(market.windDownStartedAt(), t);
    }

    // -------------------------------------------------------- close-only

    function test_WindDownRefusesNewPositions() public {
        _startWindDown();
        vm.expectRevert(IMarketVault.WindingDown.selector);
        _buy(market, alice, 10e18);
        vm.expectRevert(IMarketVault.WindingDown.selector);
        _sell(market, bob, 10e18);
    }

    /// A long cannot grow or flip; it can shrink and close.
    function test_WindDownRefusesIncreasesAndFlips() public {
        _buy(market, alice, 50e18);
        _startWindDown();
        vm.expectRevert(IMarketVault.WindingDown.selector);
        _buy(market, alice, 1e18);
        vm.expectRevert(IMarketVault.WindingDown.selector);
        _sell(market, alice, 60e18);

        _sell(market, alice, 20e18);
        assertEq(_size(market, alice), 30e18);
        _close(market, alice);
        assertEq(_size(market, alice), 0);
    }

    function test_WindDownRefusesLiquidityDeposits() public {
        _startWindDown();
        _fund(market, backer, 1000e6);
        vm.expectRevert(IMarketVault.WindingDown.selector);
        vm.prank(backer);
        market.depositLiquidity(1000e6);
        address fresh = makeAddr("fresh");
        _fund(market, fresh, 1000e6);
        vm.expectRevert(IMarketVault.WindingDown.selector);
        vm.prank(fresh);
        market.depositLiquidity(1000e6);
    }

    /// Margin withdrawals, liquidations and liquidity withdrawals keep working.
    function test_WindDownKeepsExitsOpen() public {
        _buy(market, alice, 100e18);
        _sell(market, bob, 100e18);
        vm.prank(backer);
        market.requestWithdrawal(10_000e6);
        _startWindDown();

        uint256 free = market.withdrawable(carol);
        vm.prank(carol);
        market.withdrawMargin(free);
        assertEq(market.margin(carol), 0);

        vm.warp(block.timestamp + market.WITHDRAWAL_COOLDOWN());
        vm.prank(backer);
        assertGt(market.withdrawLiquidity(), 0);

        // Bob's short goes under maintenance when the price nearly triples.
        adapter.setPrice(290e18);
        assertTrue(market.isLiquidatable(bob));
        vm.prank(keeper);
        market.liquidate(bob);
        assertTrue(_size(market, bob) == 0 || !market.isLiquidatable(bob));
    }

    // ------------------------------------------------------- closeExpired

    function test_CloseExpiredRefusedBeforeWindDown() public {
        _buy(market, alice, 10e18);
        vm.warp(block.timestamp + 365 days);
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.WindDownNotExpired.selector, 0));
        _closeExpired(alice, keeper);
    }

    function test_CloseExpiredRefusedBeforeSevenDays() public {
        _buy(market, alice, 10e18);
        _startWindDown();
        uint256 opensAt = market.closeExpiredOpensAt();
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.WindDownNotExpired.selector, opensAt));
        _closeExpired(alice, keeper);
        vm.warp(opensAt - 1);
        vm.expectRevert(abi.encodeWithSelector(IPerpMarket.WindDownNotExpired.selector, opensAt));
        _closeExpired(alice, keeper);
        vm.warp(opensAt);
        _closeExpired(alice, keeper);
        assertEq(_size(market, alice), 0);
    }

    function test_CloseExpiredNeedsAPosition() public {
        _startWindDown();
        vm.warp(block.timestamp + PERIOD);
        vm.expectRevert(IPerpMarket.NoPosition.selector);
        _closeExpired(alice, keeper);
    }

    /// The account's position, closed by anyone, emits PositionChanged as a close would, with
    /// no fees, and PositionExpired naming the caller; the caller is paid nothing.
    function test_CloseExpiredEmitsAndPaysNoBounty() public {
        _buy(market, alice, 40e18);
        uint256 entry = _entry(market, alice);
        _startWindDown();
        vm.warp(block.timestamp + PERIOD);
        adapter.setPrice(110e18);
        int256 pnl = int256(40e18 * (110e18 - entry) / 1e30);

        vm.expectEmit(address(market));
        emit PositionChanged(alice, -40e18, 0, 0, 110e18, pnl, 0, 0);
        vm.expectEmit(address(market));
        emit PositionExpired(alice, keeper);
        _closeExpired(alice, keeper);
        assertEq(usdc.balanceOf(keeper), 0);
        assertEq(market.longSize(), 0);
    }

    /// closeExpired is the account's own close at the same moment, minus the trading and skew
    /// fees: same fill, same PnL, same profit paid, in every price state, reference readable
    /// or not, long or short.
    function testFuzz_CloseExpiredIsCloseWithoutFees(
        bool long,
        uint256 priceSeed,
        uint8 statusSeed,
        bool refOk,
        uint256 refSeed
    ) public {
        address who = alice;
        if (long) _buy(market, who, 80e18);
        else _sell(market, who, 80e18);
        _buy(market, bob, 20e18);
        _startWindDown();
        vm.warp(block.timestamp + PERIOD + 1 hours);

        uint256 price = bound(priceSeed, 60e18, 160e18);
        adapter.setPrice(price);
        adapter.setRef(refOk, bound(refSeed, price * 97 / 100, price * 103 / 100));
        adapter.setStatus(PriceStatus(statusSeed % 3));

        uint256 snap = vm.snapshotState();
        IPerpMarket.TradeResult memory own = _close(market, who);
        uint256 marginByClose = market.margin(who);
        vm.revertToState(snap);

        uint256 held = usdc.balanceOf(address(market));
        uint256 owed = market.treasuryOwed() + market.creatorFeesOwed();
        vm.recordLogs();
        _closeExpired(who, keeper);
        assertEq(_size(market, who), 0);
        // The close's PnL and profit, without its fees.
        assertEq(market.margin(who), marginByClose + own.tradingFee + own.skewFee);
        (uint256 fill, int256 pnl, uint256 fee, uint256 skewFee) = _expiredLog();
        assertEq(fill, own.fillPrice);
        assertEq(pnl, own.realizedPnl);
        assertEq(fee + skewFee, 0);
        // Nothing leaves the market and no fee is owed: no bounty, no fee shares.
        assertEq(usdc.balanceOf(keeper), 0);
        assertEq(usdc.balanceOf(address(market)), held);
        assertEq(market.treasuryOwed() + market.creatorFeesOwed(), owed);
    }

    function _expiredLog()
        internal
        returns (uint256 fill, int256 pnl, uint256 fee, uint256 skewFee)
    {
        bytes32 topic = keccak256(
            "PositionChanged(address,int256,int256,uint256,uint256,int256,uint256,uint256)"
        );
        uint256 found;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(market) || logs[i].topics[0] != topic) continue;
            ++found;
            (,,, fill, pnl, fee, skewFee) = abi.decode(
                logs[i].data, (int256, int256, uint256, uint256, int256, uint256, uint256)
            );
        }
        assertEq(found, 1);
    }

    // -------------------------------------------------------- stake out

    /// A matched long and short would hold the stake forever; after the wind-down period
    /// anyone closes both, open interest is zero, and the creator takes the whole stake out.
    function test_StakeLeavesAfterMatchedBookExpires() public {
        _buy(market, alice, 100e18);
        _sell(market, bob, 100e18);
        uint256 held = market.creatorStake();
        vm.prank(creator);
        market.requestStakeWithdrawal(held);
        _startWindDown();

        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(IMarketVault.OpenInterestNotZero.selector);
        vm.prank(creator);
        market.withdrawCreatorStake();

        vm.warp(market.closeExpiredOpensAt());
        _closeExpired(alice, keeper);
        _closeExpired(bob, keeper);
        assertEq(market.longSize() + market.shortSize(), 0);

        uint256 stake = market.creatorStake();
        vm.prank(creator);
        market.requestStakeWithdrawal(stake);
        vm.warp(block.timestamp + market.WITHDRAWAL_COOLDOWN());
        uint256 before = usdc.balanceOf(creator);
        vm.prank(creator);
        market.withdrawCreatorStake();
        assertEq(usdc.balanceOf(creator) - before, stake);
        assertEq(market.creatorStake(), 0);
    }
}
