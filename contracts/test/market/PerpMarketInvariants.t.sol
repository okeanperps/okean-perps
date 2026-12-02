// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockPriceAdapter} from "../mocks/MockPriceAdapter.sol";

/// @notice Drives one market through random deposits, trades, closes, withdrawals, funding
///         settlements, creator stake and liquidity moves, fee claims, price moves,
///         price-status changes and time. Checks rounding, fill and payout rules on every
///         call and counts anything that breaks them.
contract MarketHandler is Test {
    int256 internal constant SCALE = 1e30;
    uint256 internal constant BPS = 10_000;

    PerpMarket public market;
    TestUSDC public usdc;
    MockPriceAdapter public adapter;
    address public backer;
    address public creator;
    address[3] public traders;
    address[2] public lps;

    uint256 public usdcIn;
    uint256 public usdcOut;
    uint256 public forbiddenSuccesses;
    uint256 public roundingViolations;
    uint256 public fillViolations;
    uint256 public capViolations;
    uint256 public settleReverts;
    uint256 public closeReverts;
    uint256 public withdrawReverts;
    uint256 public trades;
    uint256 public closes;
    uint256 public lpDeposits;
    uint256 public capitalIn;
    uint256 public capitalOut;
    uint256 public payoutViolations;

    constructor(
        PerpMarket market_,
        TestUSDC usdc_,
        MockPriceAdapter adapter_,
        address backer_,
        address creator_
    ) {
        market = market_;
        usdc = usdc_;
        adapter = adapter_;
        backer = backer_;
        creator = creator_;
        traders = [makeAddr("trader0"), makeAddr("trader1"), makeAddr("trader2")];
        lps = [backer_, makeAddr("lp1")];
    }

    function lp(uint256 i) public view returns (address) {
        return lps[i % 2];
    }

    function trader(uint256 i) public view returns (address) {
        return traders[i % 3];
    }

    // -------------------------------------------------------------- money

    function deposit(uint256 who, uint256 amount) external {
        address t = trader(who);
        amount = bound(amount, 100e6, 50_000e6);
        deal(address(usdc), t, amount);
        vm.startPrank(t);
        usdc.approve(address(market), amount);
        market.depositMargin(amount);
        vm.stopPrank();
        usdcIn += amount;
    }

    function stake(uint256 amount) external {
        amount = bound(amount, 1e6, 20_000e6);
        deal(address(usdc), creator, amount);
        vm.startPrank(creator);
        usdc.approve(address(market), amount);
        market.depositCreatorStake(amount);
        vm.stopPrank();
        usdcIn += amount;
        capitalIn += amount;
    }

    function provideLiquidity(uint256 who, uint256 amount) external {
        address l = lp(who);
        amount = bound(amount, 100e6, 100_000e6);
        deal(address(usdc), l, amount);
        vm.startPrank(l);
        usdc.approve(address(market), amount);
        try market.depositLiquidity(amount) {
            usdcIn += amount;
            capitalIn += amount;
            ++lpDeposits;
        } catch {}
        vm.stopPrank();
    }

    function requestWithdrawal(uint256 who, uint256 bps) external {
        address l = lp(who);
        uint256 shares = Math.mulDiv(market.sharesOf(l), bound(bps, 1, BPS), BPS);
        if (shares == 0) return;
        vm.prank(l);
        market.requestWithdrawal(shares);
    }

    function withdrawLiquidity(uint256 who) external {
        address l = lp(who);
        vm.prank(l);
        vm.recordLogs();
        try market.withdrawLiquidity() returns (uint256 amount) {
            usdcOut += amount;
            capitalOut += amount;
            capitalOut += _remainderToInsurance();
        } catch {}
    }

    /// Liquidity left behind by the last shares leaves the vault ledger for insurance.
    function _remainderToInsurance() internal returns (uint256 moved) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IMarketVault.LiquidityRemainderToInsurance.selector) {
                moved += abi.decode(logs[i].data, (uint256));
            }
        }
    }

    function requestStake(uint256 amount) external {
        uint256 held = market.creatorStake();
        if (held == 0) return;
        vm.prank(creator);
        market.requestStakeWithdrawal(bound(amount, 1, held));
    }

    function withdrawStake() external {
        uint256 before = usdc.balanceOf(creator);
        vm.prank(creator);
        try market.withdrawCreatorStake() {
            uint256 amount = usdc.balanceOf(creator) - before;
            usdcOut += amount;
            capitalOut += amount;
        } catch {}
    }

    function claimFees() external {
        uint256 t = market.treasuryOwed();
        uint256 c = market.creatorFeesOwed();
        if (t > 0) {
            market.claimTreasury();
            usdcOut += t;
        }
        if (c > 0) {
            market.claimCreatorFees();
            usdcOut += c;
        }
    }

    function withdraw(uint256 who, uint256 amount) external {
        address t = trader(who);
        uint256 free = market.withdrawable(t);
        if (free == 0) return;
        amount = bound(amount, 1, free);
        vm.prank(t);
        try market.withdrawMargin(amount) {
            usdcOut += amount;
        } catch {
            ++withdrawReverts;
        }
    }

    // ------------------------------------------------------------- trading

    /// @param notional Trade size in USDC, between 20 and 20,000, turned into tokens at the mark.
    function trade(uint256 who, uint256 notional, bool buy) external {
        address t = trader(who);
        uint256 size = Math.mulDiv(bound(notional, 20e6, 20_000e6), 1e30, adapter.lastPrice());
        _trade(t, buy ? int256(size) : -int256(size));
    }

    /// A trade sized at 2x to 4.8x the trader's margin, so losses can outrun margin.
    function levered(uint256 who, uint256 levBps, bool buy) external {
        address t = trader(who);
        uint256 notional = Math.mulDiv(market.margin(t), bound(levBps, 20_000, 48_000), BPS);
        if (notional < 20e6) return;
        uint256 size = Math.mulDiv(notional, 1e30, adapter.lastPrice());
        _trade(t, buy ? int256(size) : -int256(size));
    }

    function _trade(address t, int256 delta) internal {
        uint256 mark = adapter.lastPrice();
        (int256 s0, uint256 e0,) = market.positions(t);
        bool refOk = adapter.refOk();
        uint256 ref = adapter.refPrice();
        PriceStatus st = adapter.status();
        uint256 longBefore = market.longSize();
        uint256 shortBefore = market.shortSize();
        (uint256 b, uint256 c) = _backingAndClaims(t);

        vm.prank(t);
        try market.trade(delta, delta > 0 ? type(uint256).max : 0) returns (
            IPerpMarket.TradeResult memory r
        ) {
            ++trades;
            _checkFill(delta > 0, r.fillPrice, mark, refOk, ref);
            _checkTrade(t, s0, e0, delta, r, st, refOk);
            _checkCaps(longBefore, shortBefore);
            _checkPayout(r, b, c);
        } catch {}
    }

    function close(uint256 who) external {
        address t = trader(who);
        (int256 s0,,) = market.positions(t);
        if (s0 == 0) return;
        (uint256 b, uint256 c) = _backingAndClaims(t);
        uint256 e0;
        (s0, e0,) = market.positions(t);
        uint256 mark = adapter.lastPrice();
        bool refOk = adapter.refOk();
        uint256 ref = adapter.refPrice();
        PriceStatus st = adapter.status();

        vm.prank(t);
        try market.close(s0 > 0 ? 0 : type(uint256).max) returns (
            IPerpMarket.TradeResult memory r
        ) {
            _checkFill(s0 < 0, r.fillPrice, mark, refOk, ref);
            ++closes;
            _checkTrade(t, s0, e0, -s0, r, st, refOk);
            _checkPayout(r, b, c);
        } catch {
            ++closeReverts;
        }
    }

    function settle(uint256 who) external {
        address t = trader(who);
        (int256 s,, int256 snap) = market.positions(t);
        uint256 m0 = market.margin(t);
        try market.settleFunding(t) {}
        catch {
            ++settleReverts;
            return;
        }
        if (s == 0) return;
        int256 idx = s > 0 ? market.longFundingIndex() : market.shortFundingIndex();
        int256 exact = (s > 0 ? s : -s) * (idx - snap);
        int256 moved = int256(market.margin(t)) - int256(m0);
        if (exact > 0) {
            // A debt: the trader pays at least the exact amount unless margin ran out.
            if (market.margin(t) > 0 && -moved * SCALE < exact) ++roundingViolations;
        } else if (exact < 0) {
            // A credit: the trader receives at most the exact amount.
            if (moved * SCALE > -exact) ++roundingViolations;
        }
    }

    /// Parties barred from trading try anyway; traders try to back the market.
    function forbidden(uint256 which, uint256 who) external {
        address p = which % 2 == 0 ? backer : creator;
        deal(address(usdc), p, 100e6);
        vm.startPrank(p);
        usdc.approve(address(market), 100e6);
        try market.depositMargin(100e6) {
            ++forbiddenSuccesses;
        } catch {}
        try market.trade(1e18, type(uint256).max) {
            ++forbiddenSuccesses;
        } catch {}
        vm.stopPrank();

        address t = trader(who);
        if (market.margin(t) == 0) {
            (int256 s,,) = market.positions(t);
            if (s == 0) return; // an empty account may become a backer; not a self-trade
        }
        deal(address(usdc), t, 100e6);
        vm.startPrank(t);
        usdc.approve(address(market), 100e6);
        try market.depositLiquidity(100e6) {
            ++forbiddenSuccesses;
        } catch {}
        vm.stopPrank();
    }

    // ------------------------------------------------------- price and time

    /// A one-step move of 10% to 80%, large enough for losses to exceed margin and for
    /// claims to exceed the vault.
    function shock(uint256 bps, bool up) external {
        uint256 p = adapter.lastPrice();
        uint256 step = Math.mulDiv(p, bound(bps, 1000, 8000), BPS);
        p = up ? p + step : p - step;
        adapter.setPrice(bound(p, 1e18, 1e21));
    }

    function movePrice(uint256 bps, bool up) external {
        uint256 p = adapter.lastPrice();
        uint256 step = Math.mulDiv(p, bound(bps, 0, 1000), BPS);
        p = up ? p + step : p - step;
        adapter.setPrice(bound(p, 1e18, 1e21));
    }

    /// The reference lags the mark by up to 3%; one call in four leaves it unreadable.
    function lagReference(uint256 bps, bool above, uint256 okSeed) external {
        uint256 p = adapter.lastPrice();
        uint256 off = Math.mulDiv(p, bound(bps, 0, 300), BPS);
        adapter.setRef(okSeed % 4 != 0, above ? p + off : p - off);
        adapter.setBand(bound(bps, 0, 300) <= 200);
    }

    /// Live most of the time; CloseOnly and Paused one call in six each.
    function setStatus(uint256 s) external {
        uint256 r = s % 6;
        adapter.setStatus(
            r == 4 ? PriceStatus.CloseOnly : (r == 5 ? PriceStatus.Paused : PriceStatus.Live)
        );
    }

    function elapse(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, 1 days));
    }

    // ---------------------------------------------------------- checks

    function _checkFill(bool buy, uint256 fill, uint256 mark, bool refOk, uint256 ref) internal {
        uint256 expected = refOk ? (buy ? Math.max(mark, ref) : Math.min(mark, ref)) : mark;
        if (fill != expected) ++fillViolations;
    }

    function _checkTrade(
        address t,
        int256 s0,
        uint256 e0,
        int256 delta,
        IPerpMarket.TradeResult memory r,
        PriceStatus st,
        bool refOk
    ) internal {
        uint256 absDelta = uint256(delta > 0 ? delta : -delta);
        int256 fill = int256(r.fillPrice);

        // Trading fee: at least the exact fee, unless the margin ran out paying it.
        if (market.margin(t) > 0) {
            uint256 feeNum = absDelta * r.fillPrice * 6;
            if (r.tradingFee * 1e30 * BPS < feeNum) ++roundingViolations;
        }

        // Realized PnL on the reduced part: never above the exact value.
        bool reducing = s0 != 0 && (s0 > 0) != (delta > 0);
        if (reducing) {
            int256 abs0 = s0 > 0 ? s0 : -s0;
            int256 reduced = int256(absDelta) < abs0 ? int256(absDelta) : abs0;
            int256 dir = s0 > 0 ? int256(1) : int256(-1);
            int256 exact = reduced * (fill - int256(e0)) * dir;
            bool clamp = st == PriceStatus.Paused || !refOk;
            if (r.realizedPnl * SCALE > exact) ++roundingViolations;
            if (clamp && r.realizedPnl > 0) ++roundingViolations;
            if (exact > 0 && r.realizedPnl == 0) {
                if (!clamp && exact >= SCALE) ++roundingViolations;
            } else if (r.realizedPnl * SCALE + SCALE <= exact) {
                ++roundingViolations;
            }
        } else if (r.realizedPnl != 0) {
            ++roundingViolations;
        }

        // Entry price after an increase: never better for the trader than the exact average.
        (int256 s1, uint256 e1,) = market.positions(t);
        if (s1 != 0 && s0 != 0 && (s1 > 0) == (s0 > 0) && (s1 > 0 ? s1 > s0 : s1 < s0)) {
            uint256 a0 = uint256(s0 > 0 ? s0 : -s0);
            uint256 a1 = uint256(s1 > 0 ? s1 : -s1);
            uint256 exactNum = a0 * e0 + (a1 - a0) * r.fillPrice;
            if (s1 > 0 ? e1 * a1 < exactNum : e1 * a1 > exactNum) ++roundingViolations;
        } else if (s1 != 0 && (s0 == 0 || (s1 > 0) != (s0 > 0))) {
            if (e1 != r.fillPrice) ++roundingViolations;
        }
    }

    /// @dev Settles `t`'s funding, then returns the backing that can pay winners and the
    ///      traders' total claims, exactly as the next trade in this block will see them.
    function _backingAndClaims(address t) internal returns (uint256 b, uint256 c) {
        market.settleFunding(t);
        b = market.creatorStake() + market.lpAssets() + market.insurance();
        c = market.traderClaims();
    }

    /// Invariant 3: a winner is never paid more than owed or than the backing, and is scaled by
    /// backing / claims when claims exceed the backing.
    function _checkPayout(IPerpMarket.TradeResult memory r, uint256 b, uint256 c) internal {
        if (r.realizedPnl <= 0) {
            if (r.profitPaid != 0) ++payoutViolations;
            return;
        }
        uint256 owed = uint256(r.realizedPnl);
        if (r.profitPaid > owed || r.profitPaid > b) ++payoutViolations;
        if (c > b && r.profitPaid * c > owed * b) ++payoutViolations;
    }

    /// A side that grew in this trade must be within the open-interest cap at the mark.
    function _checkCaps(uint256 longBefore, uint256 shortBefore) internal {
        uint256 mark = adapter.lastPrice();
        uint256 cap = market.maxOpenInterest();
        if (market.longSize() > longBefore) {
            if (Math.mulDiv(market.longSize(), mark, 1e30, Math.Rounding.Ceil) > cap) {
                ++capViolations;
            }
        }
        if (market.shortSize() > shortBefore) {
            if (Math.mulDiv(market.shortSize(), mark, 1e30, Math.Rounding.Ceil) > cap) {
                ++capViolations;
            }
        }
    }
}

contract PerpMarketInvariantTest is Test {
    PerpMarket internal market;
    TestUSDC internal usdc;
    MockPriceAdapter internal adapter;
    MarketHandler internal handler;
    address internal backer = makeAddr("backer");
    address internal creator = makeAddr("creator");
    address internal treasury = makeAddr("treasury");

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        adapter = new MockPriceAdapter(keccak256("pinned pool"), 100e18);
        market = new PerpMarket(
            IERC20(address(usdc)),
            IPriceAdapter(address(adapter)),
            MarketTiers.Tier.Standard,
            1_000_000e6,
            creator,
            treasury
        );
        handler = new MarketHandler(market, usdc, adapter, backer, creator);
        handler.stake(5000e6);
        handler.provideLiquidity(0, 100_000e6);
        handler.provideLiquidity(1, 100_000e6);
        targetContract(address(handler));
    }

    function _sumMargins() internal view returns (uint256 sum) {
        for (uint256 i; i < 3; ++i) {
            sum += market.margin(handler.trader(i));
        }
        sum += market.margin(backer) + market.margin(creator) + market.margin(handler.lp(1));
    }

    function _recorded() internal view returns (uint256) {
        return _sumMargins() + market.creatorStake() + market.lpAssets() + market.insurance()
            + market.treasuryOwed() + market.creatorFeesOwed();
    }

    /// Invariant 1: no value created. The market's USDC equals every recorded balance, and
    /// equals what came in minus what went out.
    function invariant_NoValueCreated() public view {
        uint256 balance = usdc.balanceOf(address(market));
        assertEq(balance, _recorded(), "balance != recorded");
        assertEq(balance, handler.usdcIn() - handler.usdcOut(), "balance != in - out");
    }

    /// Invariant 4: funding is zero-sum. What the crowded side is charged equals what the thin
    /// side and the backing receive, and settling funding never fails or underflows a margin.
    function invariant_FundingIsZeroSum() public view {
        assertEq(
            market.fundingPaidByCrowded(),
            market.fundingToThin() + market.fundingToBacking(),
            "funding not zero-sum"
        );
        assertEq(handler.settleReverts(), 0, "funding settlement reverted");
    }

    /// Invariant 7: no self-trades. Backers and the creator never trade, traders never back,
    /// and every owner has a single net position.
    function invariant_NoSelfTrades() public view {
        assertEq(handler.forbiddenSuccesses(), 0, "forbidden party traded");
        (int256 bs,,) = market.positions(backer);
        (int256 cs,,) = market.positions(creator);
        assertEq(bs, 0);
        assertEq(cs, 0);
        uint256 longs;
        uint256 shorts;
        for (uint256 i; i < 3; ++i) {
            (int256 s,,) = market.positions(handler.trader(i));
            if (s > 0) longs += uint256(s);
            else shorts += uint256(-s);
        }
        assertEq(market.longSize(), longs, "long size != positions");
        assertEq(market.shortSize(), shorts, "short size != positions");
    }

    /// Every amount rounds against the trader and in favour of the market.
    function invariant_RoundingFavoursMarket() public view {
        assertEq(handler.roundingViolations(), 0);
    }

    /// Every fill is at the worse of mark and entry reference (mark alone when unreadable).
    function invariant_FillsAtWorsePrice() public view {
        assertEq(handler.fillViolations(), 0);
    }

    /// Exit is never blocked: closing and withdrawing free margin always succeed.
    function invariant_ExitAlwaysOpen() public view {
        assertEq(handler.closeReverts(), 0, "close reverted");
        assertEq(handler.withdrawReverts(), 0, "withdraw of free margin reverted");
    }

    /// Invariant 2: vault loss is bounded. Stake and liquidity always equal what was put in,
    /// minus what was taken out, plus income, minus what was paid to traders; payouts never
    /// exceed capital plus income, so the vault can never owe more than it holds.
    function invariant_VaultLossBounded() public view {
        uint256 v = market.creatorStake() + market.lpAssets();
        assertEq(
            v + handler.capitalOut() + market.vaultPaid(),
            handler.capitalIn() + market.vaultIncome(),
            "vault ledger broken"
        );
        assertLe(market.vaultPaid(), handler.capitalIn() + market.vaultIncome());
        assertEq(
            market.totalShares(),
            market.sharesOf(handler.lp(0)) + market.sharesOf(handler.lp(1)),
            "shares != holders"
        );
    }

    /// Invariant 3: winners are never overpaid, and the payout ratio never exceeds one.
    function invariant_WinnersNeverOverpaid() public view {
        assertEq(handler.payoutViolations(), 0, "winner overpaid");
        assertLe(market.haircutRatio(), 1e18);
    }

    /// Every run must open and close real positions and take liquidity, so the invariants
    /// above can never pass on an empty book.
    function afterInvariant() public view {
        assertGt(handler.trades(), 0, "no successful trade in this run");
        assertGt(handler.closes(), 0, "no successful close in this run");
        assertGt(handler.lpDeposits(), 0, "no liquidity deposit in this run");
    }

    function invariant_OpenInterestWithinCap() public view {
        assertEq(handler.capViolations(), 0);
    }
}

/// @notice Invariant 10: markets are sealed. Two markets share USDC and a price adapter; random
///         activity on market A (including price moves) never changes anything stored by
///         market B or the USDC it holds.
contract SealedMarketsInvariantTest is Test {
    PerpMarket internal a;
    PerpMarket internal b;
    TestUSDC internal usdc;
    MockPriceAdapter internal adapter;
    MarketHandler internal handler;

    address internal creatorB = makeAddr("creatorB");
    address internal lpB = makeAddr("lpB");
    address internal traderB = makeAddr("traderB");

    bytes32 internal snapshot;
    uint256 internal balanceB;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        adapter = new MockPriceAdapter(keccak256("pinned pool"), 100e18);
        a = _market(makeAddr("creatorA"));
        b = _market(creatorB);

        handler = new MarketHandler(a, usdc, adapter, makeAddr("backer"), makeAddr("creatorA"));
        handler.stake(5000e6);
        handler.provideLiquidity(0, 100_000e6);

        _fund(creatorB, 5000e6);
        vm.prank(creatorB);
        b.depositCreatorStake(5000e6);
        _fund(lpB, 50_000e6);
        vm.prank(lpB);
        b.depositLiquidity(50_000e6);
        _fund(traderB, 5000e6);
        vm.startPrank(traderB);
        b.depositMargin(5000e6);
        b.trade(10e18, type(uint256).max);
        vm.stopPrank();

        snapshot = _stateOf(b);
        balanceB = usdc.balanceOf(address(b));
        targetContract(address(handler));
    }

    function _market(address creator_) internal returns (PerpMarket) {
        return new PerpMarket(
            IERC20(address(usdc)),
            IPriceAdapter(address(adapter)),
            MarketTiers.Tier.Standard,
            1_000_000e6,
            creator_,
            makeAddr("treasury")
        );
    }

    function _fund(address who, uint256 amount) internal {
        deal(address(usdc), who, amount);
        vm.prank(who);
        usdc.approve(address(b), amount);
    }

    function _stateOf(PerpMarket m) internal view returns (bytes32) {
        (int256 size, uint256 entry, int256 snap) = m.positions(traderB);
        bytes memory vault = abi.encode(
            m.creatorStake(),
            m.lpAssets(),
            m.totalShares(),
            m.sharesOf(lpB),
            m.insurance(),
            m.treasuryOwed(),
            m.creatorFeesOwed(),
            m.badDebt(),
            m.vaultIncome(),
            m.vaultPaid()
        );
        bytes memory book = abi.encode(
            m.margin(traderB),
            size,
            entry,
            snap,
            m.longSize(),
            m.shortSize(),
            m.longFundingIndex(),
            m.shortFundingIndex(),
            m.lastFundingTime()
        );
        return keccak256(abi.encode(vault, book));
    }

    function invariant_OtherMarketUntouched() public view {
        assertEq(_stateOf(b), snapshot, "market B state changed");
        assertEq(usdc.balanceOf(address(b)), balanceB, "market B balance changed");
    }

    function invariant_MarketABalancedOnItsOwn() public view {
        uint256 recorded = a.creatorStake() + a.lpAssets() + a.insurance() + a.treasuryOwed()
            + a.creatorFeesOwed();
        for (uint256 i; i < 3; ++i) {
            recorded += a.margin(handler.trader(i));
        }
        assertEq(usdc.balanceOf(address(a)), recorded, "market A balance != its own ledger");
    }
}
