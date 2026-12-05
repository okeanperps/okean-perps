// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockPriceAdapter} from "../mocks/MockPriceAdapter.sol";

/// @notice Drives one market through random deposits, trades, closes, withdrawals, funding
///         settlements, liquidations, creator stake and liquidity moves, fee claims, price
///         moves, price-status changes and time, and, where enabled, the wind-down and
///         closeExpired. Checks rounding, fill and payout rules on every call and counts
///         anything that breaks them.
contract MarketHandler is Test {
    int256 internal constant SCALE = 1e30;
    uint256 internal constant BPS = 10_000;
    /// Standard tier maintenance margin.
    uint256 internal constant MAINTENANCE_BPS = 1000;

    struct LiquidationSnapshot {
        int256 size;
        uint256 entry;
        uint256 margin;
        uint256 insurance;
        uint256 badDebt;
        uint256 callerBalance;
        uint256 mark;
        bool refOk;
        uint256 ref;
        PriceStatus status;
        bool unhealthy;
        uint256 backing;
        uint256 claims;
    }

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

    address public keeper;
    uint256 public liquidations;
    uint256 public partialLiquidations;
    uint256 public fullLiquidations;
    uint256 public underwaterLiquidations;
    uint256 public healthyLiquidations;
    uint256 public missedLiquidations;
    uint256 public healthViewViolations;
    uint256 public partialHealthViolations;
    uint256 public worseThanCloseViolations;
    uint256 public liquidationPayoutViolations;
    uint256 public liquidationFees;
    uint256 public liquidationBountiesPaid;
    uint256 public insuranceBountiesPaid;

    /// The wind-down is off unless the suite turns it on: once started, a market stays
    /// close-only for the rest of the run.
    bool public windDownEnabled;
    address internal immutable SUITE;
    uint256 public windDownViolations;
    uint256 public expiredCloses;
    uint256 public expiredRefusals;
    /// closeExpired was due but every position had already gone.
    uint256 public expiredEmptyBooks;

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
        keeper = makeAddr("keeper");
        SUITE = msg.sender;
    }

    function enableWindDown() external {
        if (msg.sender == SUITE) windDownEnabled = true;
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
            if (market.windDownStartedAt() != 0) ++windDownViolations;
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
        uint256[3] memory before = [market.longSize(), market.shortSize(), market.openInterestCap()];
        (uint256 b, uint256 c) = _backingAndClaims(t);

        vm.prank(t);
        try market.trade(delta, delta > 0 ? type(uint256).max : 0) returns (
            IPerpMarket.TradeResult memory r
        ) {
            ++trades;
            _checkFill(delta > 0, r.fillPrice, mark, refOk, ref);
            _checkTrade(t, s0, e0, delta, r, st, refOk);
            _checkCaps(before);
            _checkPayout(r, b, c);
            (int256 s1,,) = market.positions(t);
            bool opened =
                s1 != 0 && (s0 == 0 || (s1 > 0) != (s0 > 0) || (s1 > 0 ? s1 > s0 : s1 < s0));
            if (opened && market.windDownStartedAt() != 0) ++windDownViolations;
        } catch {}
    }

    /// Closes `who`'s position, or the next trader's that holds one.
    function close(uint256 who) external {
        address t = trader(who);
        (int256 s0,,) = market.positions(t);
        for (uint256 i = 1; i < 3 && s0 == 0; ++i) {
            t = trader(who + i);
            (s0,,) = market.positions(t);
        }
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

    // --------------------------------------------------------- liquidation

    /// Anyone may call: a keeper, a backer, the creator, another backer or the account itself.
    function _caller(uint256 seed, address t) internal view returns (address) {
        uint256 r = seed % 5;
        if (r == 0) return keeper;
        if (r == 1) return backer;
        if (r == 2) return creator;
        if (r == 3) return lp(1);
        return t;
    }

    function liquidate(uint256 who, uint256 callerSeed) external {
        address t = trader(who);
        _liquidate(t, _caller(callerSeed, t));
    }

    /// Moves the price so the largest position's equity lands at `kBps` of maintenance, lags
    /// the reference, then liquidates. A third of the time underwater (-150% to -0.01%), a
    /// third between 30% and 95% where a partial cut is possible, a third anywhere up to 99%.
    /// Opens a position first if nobody holds one, and lifts a pause, so every call reaches a
    /// liquidation; the paused path is left to `liquidate` and `setStatus`.
    function pushAndLiquidate(
        uint256 who,
        uint256 mode,
        int256 kBps,
        uint256 refBps,
        uint256 callerSeed
    ) external {
        if (adapter.status() == PriceStatus.Paused) {
            adapter.setStatus(callerSeed % 2 == 0 ? PriceStatus.Live : PriceStatus.CloseOnly);
        }
        address t = _largestPosition();
        if (t == address(0)) t = _openFor(trader(who), refBps);
        if (t == address(0)) return;
        _withdrawFree(t);
        uint256 r = mode % 3;
        int256 k = r == 0
            ? bound(kBps, -15_000, -1)
            : (r == 1 ? bound(kBps, 3000, 9500) : bound(kBps, -15_000, 9900));
        uint256 price = _priceForEquity(t, k);
        if (price < 1e18 || price > 1e21) return;
        adapter.setPrice(price);
        uint256 off = Math.mulDiv(price, bound(refBps, 0, 300), BPS);
        if (refBps % 4 != 0) {
            adapter.setRef(true, refBps % 2 == 0 ? price + off : price - off);
        } else if (refBps % 8 == 0) {
            adapter.setRef(false, 0);
        }
        _liquidate(t, _caller(callerSeed, t));
    }

    /// A partial liquidation in every run: opens a fresh 3x position for `who` on the side
    /// that does not widen skew, takes out its free margin, moves the price until equity is
    /// 80% to 99% of maintenance (just below it), with the reference at the mark, and
    /// liquidates. At that depth the cut is about 35% to 50% of a position of at least 3,000
    /// USDC, so it is always partial. Price, creator stake and backing are first brought back
    /// to a state where a position can open.
    function liquidateJustBelowMaintenance(
        uint256 who,
        uint256 amount,
        int256 depthBps,
        uint256 callerSeed
    ) external {
        address t = trader(who);
        adapter.setStatus(PriceStatus.Live);
        adapter.setOpenInterestCap(true, type(uint256).max);
        adapter.setPrice(adapter.lastPrice());
        _readyToOpen(who);
        (int256 s,,) = market.positions(t);
        if (s != 0) this.close(who);

        amount = bound(amount, 1000e6, 10_000e6);
        deal(address(usdc), t, amount);
        vm.startPrank(t);
        usdc.approve(address(market), amount);
        market.depositMargin(amount);
        vm.stopPrank();
        usdcIn += amount;

        // A long needs room for the price to fall, a short for it to rise; otherwise take
        // the thin side.
        uint256 mark = adapter.lastPrice();
        int256 skew = int256(market.longSize()) - int256(market.shortSize());
        bool buy = skew == 0 ? callerSeed % 2 == 0 : skew < 0;
        if (mark < 2e18) buy = false;
        else if (mark > 5e20) buy = true;
        uint256 size = Math.mulDiv(amount * 3, 1e30, adapter.lastPrice());
        _trade(t, buy ? int256(size) : -int256(size));
        (s,,) = market.positions(t);
        if (s == 0) return;

        _withdrawFree(t);
        uint256 price = _priceForEquity(t, bound(depthBps, 8000, 9900));
        if (price < 1e18 || price > 1e21) return;
        adapter.setPrice(price);
        _liquidate(t, _caller(callerSeed, t));
    }

    /// Tops the creator stake up to the tier minimum and backing up to 50,000 USDC, so a
    /// position can open after losses have drained the vault.
    function _readyToOpen(uint256 who) internal {
        uint256 held = market.creatorStake();
        if (held < 5000e6) this.stake(5000e6 - held);
        if (market.backing() < 50_000e6) this.provideLiquidity(who, 100_000e6);
    }

    /// Takes out all of `t`'s free margin, leaving it at initial margin, so a price move in
    /// range can bring it to any point around maintenance.
    function _withdrawFree(address t) internal {
        uint256 free = market.withdrawable(t);
        if (free == 0) return;
        vm.prank(t);
        try market.withdrawMargin(free) {
            usdcOut += free;
        } catch {
            ++withdrawReverts;
        }
    }

    /// Deposits for `t` and opens a long or short of 3x its margin at a live price.
    function _openFor(address t, uint256 seed) internal returns (address) {
        uint256 amount = bound(seed, 1000e6, 20_000e6);
        deal(address(usdc), t, amount);
        vm.startPrank(t);
        usdc.approve(address(market), amount);
        market.depositMargin(amount);
        vm.stopPrank();
        usdcIn += amount;
        adapter.setStatus(PriceStatus.Live);
        adapter.setOpenInterestCap(true, type(uint256).max);
        adapter.setPrice(adapter.lastPrice());
        uint256 size = Math.mulDiv(market.margin(t) * 3, 1e30, adapter.lastPrice());
        _trade(t, seed % 2 == 0 ? int256(size) : -int256(size));
        (int256 s,,) = market.positions(t);
        return s == 0 ? address(0) : t;
    }

    function _largestPosition() internal view returns (address largest) {
        uint256 most;
        for (uint256 i; i < 3; ++i) {
            (int256 s,,) = market.positions(traders[i]);
            uint256 abs = uint256(s > 0 ? s : -s);
            if (abs > most) (most, largest) = (abs, traders[i]);
        }
    }

    /// The mark at which `t`'s equity, after settling funding, is `kBps` of maintenance.
    /// Zero when there is no such price.
    function _priceForEquity(address t, int256 kBps) internal returns (uint256) {
        (int256 s, uint256 e,) = market.positions(t);
        if (s == 0) return 0;
        market.settleFunding(t);
        int256 m = int256(market.margin(t)) * SCALE;
        int256 k = kBps * int256(MAINTENANCE_BPS);
        int256 abs = s > 0 ? s : -s;
        int256 bps2 = int256(BPS * BPS);
        // Long:  m + S (P - e) = k r S P  =>  P = (S e - m) / (S (1 - k r)).
        // Short: m - S (P - e) = k r S P  =>  P = (m + S e) / (S (1 + k r)).
        int256 num = s > 0 ? abs * int256(e) - m : m + abs * int256(e);
        if (num <= 0) return 0;
        return uint256(num * bps2 / (abs * (s > 0 ? bps2 - k : bps2 + k)));
    }

    function _liquidate(address t, address caller) internal {
        (int256 s0,,) = market.positions(t);
        if (s0 == 0) return;
        LiquidationSnapshot memory snap = _snapshot(t, caller);

        vm.prank(caller);
        try market.liquidate(t) returns (IPerpMarket.LiquidationResult memory r) {
            ++liquidations;
            if (!snap.unhealthy || snap.status == PriceStatus.Paused) ++healthyLiquidations;
            uint256 paid = usdc.balanceOf(caller) - snap.callerBalance;
            usdcOut += paid;
            liquidationBountiesPaid += paid;
            liquidationFees += r.fee;
            insuranceBountiesPaid += r.insuranceBounty;
            if (paid != r.bounty) ++liquidationPayoutViolations;
            _checkLiquidationShape(t, snap, r);
            _checkLiquidationPnl(t, snap, r);
            _checkLiquidationFee(snap, r);
            IPerpMarket.TradeResult memory asTrade;
            asTrade.realizedPnl = r.realizedPnl;
            asTrade.profitPaid = r.profitPaid;
            _checkPayout(asTrade, snap.backing, snap.claims);
        } catch {
            if (snap.unhealthy && snap.status != PriceStatus.Paused) ++missedLiquidations;
        }
    }

    /// Settles funding, then records everything a liquidation in this block will see. Health
    /// is recomputed here from the position and the mark, and must match the market's views.
    function _snapshot(address t, address caller)
        internal
        returns (LiquidationSnapshot memory snap)
    {
        (snap.backing, snap.claims) = _backingAndClaims(t);
        (snap.size, snap.entry,) = market.positions(t);
        snap.margin = market.margin(t);
        snap.insurance = market.insurance();
        snap.badDebt = market.badDebt();
        snap.callerBalance = usdc.balanceOf(caller);
        snap.mark = adapter.lastPrice();
        snap.refOk = adapter.refOk() && adapter.refPrice() != 0;
        snap.ref = adapter.refPrice();
        snap.status = adapter.status();

        (int256 eq, uint256 maint) = _health(snap.size, snap.entry, snap.margin, snap.mark);
        if (market.equity(t) != eq || market.maintenanceMargin(t) != maint) {
            ++healthViewViolations;
        }
        snap.unhealthy = eq < int256(maint);
        if (market.isLiquidatable(t) != (snap.unhealthy && snap.status != PriceStatus.Paused)) {
            ++healthViewViolations;
        }
    }

    function _health(int256 size, uint256 entry, uint256 m, uint256 mark)
        internal
        pure
        returns (int256 eq, uint256 maint)
    {
        uint256 abs = uint256(size > 0 ? size : -size);
        eq = int256(m) + MarketMath.pnl(size, entry, mark);
        uint256 n = Math.mulDiv(abs, mark, 1e30, Math.Rounding.Ceil);
        maint = Math.mulDiv(n, MAINTENANCE_BPS, BPS, Math.Rounding.Ceil);
    }

    /// Sizes add up, the fill is the close price, and a partial cut leaves the account at or
    /// above maintenance with at least the minimum position.
    function _checkLiquidationShape(
        address t,
        LiquidationSnapshot memory snap,
        IPerpMarket.LiquidationResult memory r
    ) internal {
        (int256 s1, uint256 e1,) = market.positions(t);
        bool sameSide = snap.size > 0 ? r.sizeClosed > 0 : r.sizeClosed < 0;
        bool leftSide = r.sizeLeft == 0 || (snap.size > 0) == (r.sizeLeft > 0);
        if (r.sizeClosed + r.sizeLeft != snap.size || s1 != r.sizeLeft || !sameSide || !leftSide) {
            ++worseThanCloseViolations;
        }
        _checkFill(snap.size < 0, r.price, snap.mark, snap.refOk, snap.ref);

        if (r.sizeLeft == 0) {
            ++fullLiquidations;
            if (market.margin(t) == 0 && r.fee == 0) ++underwaterLiquidations;
            return;
        }
        ++partialLiquidations;
        (int256 eq1, uint256 maint1) = _health(r.sizeLeft, e1, market.margin(t), snap.mark);
        if (eq1 < int256(maint1)) ++partialHealthViolations;
        uint256 left = uint256(r.sizeLeft > 0 ? r.sizeLeft : -r.sizeLeft);
        if (Math.mulDiv(left, snap.mark, 1e30) < 10e6) ++partialHealthViolations;
    }

    /// Never worse than the trader closing the same size at the same moment, plus the fee:
    /// PnL is realized at the close price within rounding (profit clamped unless the price is
    /// live and the reference readable), and margin changes by exactly that PnL, as paid, minus
    /// the fee.
    function _checkLiquidationPnl(
        address t,
        LiquidationSnapshot memory snap,
        IPerpMarket.LiquidationResult memory r
    ) internal {
        int256 exact =
            r.sizeClosed * (int256(r.price) - int256(snap.entry));
        if (r.realizedPnl * SCALE > exact) ++worseThanCloseViolations;
        bool clamp = snap.status != PriceStatus.Live || !snap.refOk;
        if (clamp && r.realizedPnl > 0) ++worseThanCloseViolations;
        // Realized once, like a close: a loss rounds up by under one unit.
        bool clamped = clamp && exact > 0;
        if (!clamped && r.realizedPnl * SCALE + SCALE <= exact) {
            ++worseThanCloseViolations;
        }
        int256 effect = r.realizedPnl > 0 ? int256(r.profitPaid) : r.realizedPnl;
        int256 expected = int256(snap.margin) + effect;
        if (expected < 0) expected = 0;
        if (int256(market.margin(t)) + int256(r.fee) != expected) ++worseThanCloseViolations;
    }

    /// The fee is 1% of the liquidated notional at the mark at most; the bounty is half of it,
    /// capped, or, when no fee could be charged, the underwater bounty: the fee that was due,
    /// at most 5 USDC, paid only if insurance still holds it after covering bad debt.
    /// Insurance receives exactly the rest.
    function _checkLiquidationFee(
        LiquidationSnapshot memory snap,
        IPerpMarket.LiquidationResult memory r
    ) internal {
        uint256 closed = uint256(r.sizeClosed > 0 ? r.sizeClosed : -r.sizeClosed);
        uint256 n = Math.mulDiv(closed, snap.mark, 1e30, Math.Rounding.Ceil);
        if (r.fee * BPS > n * 100 + BPS) ++liquidationPayoutViolations;
        uint256 feeBounty = r.bounty - r.insuranceBounty;
        if (feeBounty * 2 > r.fee || feeBounty > 100e6) ++liquidationPayoutViolations;
        uint256 underwater = Math.min(5e6, Math.mulDiv(n, 100, BPS, Math.Rounding.Ceil));
        if (r.insuranceBounty != 0 && (r.insuranceBounty != underwater || r.fee != 0)) {
            ++liquidationPayoutViolations;
        }
        if (r.realizedPnl > 0) return; // a paid profit may draw on insurance too

        uint256 debt = market.badDebt() - snap.badDebt;
        uint256 mid = snap.insurance - Math.min(debt, snap.insurance);
        bool paid = r.fee == 0 && mid >= underwater;
        if (r.insuranceBounty != (paid ? underwater : 0)) ++liquidationPayoutViolations;
        if (market.insurance() != mid + r.fee - feeBounty - r.insuranceBounty) {
            ++liquidationPayoutViolations;
        }
    }

    // ----------------------------------------------------------- wind-down

    /// Where enabled: someone other than the creator tries to start the wind-down and is
    /// refused; the creator starts it, after opening a position if none is left, so there is
    /// something to close; a second start is refused.
    function windDown(uint256 seed) external {
        if (!windDownEnabled) return;
        if (market.windDownStartedAt() != 0) this.closeExpired(seed, seed / 2, true);
        vm.prank(seed % 2 == 0 ? keeper : trader(seed));
        try market.startWindDown() {
            ++windDownViolations;
        } catch {}
        bool started = market.windDownStartedAt() != 0;
        if (!started && _largestPosition() == address(0)) _openFor(trader(seed), seed);
        vm.prank(creator);
        try market.startWindDown() {
            if (started) ++windDownViolations;
            if (market.closeExpiredOpensAt() != vm.getBlockTimestamp() + 7 days) {
                ++windDownViolations;
            }
        } catch {
            if (!started) ++windDownViolations;
        }
    }

    /// Anyone calls closeExpired on `who`'s position, or the next trader's that holds one.
    /// Before the wind-down period has passed it must revert; with `jump`, time then moves to
    /// the moment it opens. After that it must close the whole position as the account's own
    /// close would, without fees and without paying the caller. With no position left once
    /// the wind-down has started, time moves past the period: the book is already empty.
    function closeExpired(uint256 who, uint256 callerSeed, bool jump) external {
        address t = trader(who);
        (int256 s0,,) = market.positions(t);
        for (uint256 i = 1; i < 3 && s0 == 0; ++i) {
            t = trader(who + i);
            (s0,,) = market.positions(t);
        }
        uint256 opensAt = market.closeExpiredOpensAt();
        if (s0 == 0) {
            if (opensAt == 0) return;
            if (vm.getBlockTimestamp() < opensAt) vm.warp(opensAt);
            ++expiredEmptyBooks;
            return;
        }
        address caller = _caller(callerSeed, t);
        if (opensAt == 0 || vm.getBlockTimestamp() < opensAt) {
            vm.prank(caller);
            try market.closeExpired(t) {
                ++windDownViolations;
            } catch {
                ++expiredRefusals;
            }
            if (opensAt == 0 || !jump) return;
            vm.warp(opensAt);
        }
        _closeExpired(t, caller);
    }

    function _closeExpired(address t, address caller) internal {
        LiquidationSnapshot memory snap = _snapshot(t, caller);

        vm.recordLogs();
        vm.prank(caller);
        try market.closeExpired(t) {
            ++expiredCloses;
            IPerpMarket.TradeResult memory r = _positionChanged();
            _checkFill(snap.size < 0, r.fillPrice, snap.mark, snap.refOk, snap.ref);
            (int256 s1,,) = market.positions(t);
            bool fees = r.tradingFee != 0 || r.skewFee != 0;
            if (s1 != 0 || fees || usdc.balanceOf(caller) != snap.callerBalance) {
                ++windDownViolations;
            }
            _checkExpiredPnl(t, snap, r);
            _checkPayout(r, snap.backing, snap.claims);
        } catch {
            // Once open, closing an expired position is an exit like any other.
            ++closeReverts;
        }
    }

    /// Realized as a close: never above the exact PnL, clamped unless the price is live with a
    /// readable reference, and within one unit otherwise. Margin moves by exactly the PnL as
    /// paid, and by nothing else. Sets the profit paid on `r`.
    function _checkExpiredPnl(
        address t,
        LiquidationSnapshot memory snap,
        IPerpMarket.TradeResult memory r
    ) internal {
        int256 exact =
            snap.size * (int256(r.fillPrice) - int256(snap.entry));
        bool clamp = snap.status != PriceStatus.Live || !snap.refOk;
        if (r.realizedPnl * SCALE > exact) ++roundingViolations;
        if (clamp && r.realizedPnl > 0) ++roundingViolations;
        if (!(clamp && exact > 0) && r.realizedPnl * SCALE + SCALE <= exact) {
            ++roundingViolations;
        }
        uint256 m1 = market.margin(t);
        if (r.realizedPnl > 0) {
            if (m1 < snap.margin) ++windDownViolations;
            else r.profitPaid = m1 - snap.margin;
        } else {
            int256 expected = int256(snap.margin) + r.realizedPnl;
            if (int256(m1) != (expected > 0 ? expected : int256(0))) ++windDownViolations;
        }
    }

    /// The market's one PositionChanged in the recorded logs, as a trade result.
    function _positionChanged() internal returns (IPerpMarket.TradeResult memory r) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != IPerpMarket.PositionChanged.selector) continue;
            ++found;
            (,,, r.fillPrice, r.realizedPnl, r.tradingFee, r.skewFee) = abi.decode(
                logs[i].data, (int256, int256, uint256, uint256, int256, uint256, uint256)
            );
        }
        if (found != 1) ++windDownViolations;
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
    /// The pool-depth cap: unreadable one call in four, a random level one in four, no
    /// limit otherwise.
    function setLiveCap(uint256 seed) external {
        uint256 r = seed % 4;
        if (r == 0) adapter.setOpenInterestCap(false, 0);
        else if (r == 1) adapter.setOpenInterestCap(true, bound(seed, 1000e6, 200_000e6));
        else adapter.setOpenInterestCap(true, type(uint256).max);
    }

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
            bool clamp = st != PriceStatus.Live || !refOk;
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

    /// A side that grew in this trade must be within the effective open-interest cap (the
    /// lower of the launch cap and the live pool-depth cap) at the mark.
    /// @param before Long size, short size and effective cap read before the trade.
    function _checkCaps(uint256[3] memory before) internal {
        uint256 mark = adapter.lastPrice();
        uint256 cap = before[2];
        if (market.longSize() > before[0]) {
            if (Math.mulDiv(market.longSize(), mark, 1e30, Math.Rounding.Ceil) > cap) {
                ++capViolations;
            }
        }
        if (market.shortSize() > before[1]) {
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

    function setUp() public virtual {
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
        _excludeCalls();
    }

    /// The wind-down leaves a market close-only for the rest of a run, so this suite leaves it
    /// to the wind-down suite and drives the market exactly as before it existed.
    function _excludeCalls() internal virtual {
        bytes4[] memory calls = new bytes4[](3);
        calls[0] = MarketHandler.windDown.selector;
        calls[1] = MarketHandler.closeExpired.selector;
        calls[2] = MarketHandler.enableWindDown.selector;
        excludeSelector(FuzzSelector(address(handler), calls));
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

    function invariant_OpenInterestWithinCap() public view {
        assertEq(handler.capViolations(), 0);
    }

    /// Only an account below maintenance at the mark is ever liquidated, every such account
    /// can be, and the market's health views match health recomputed from the position.
    function invariant_NeverLiquidatedWhileHealthy() public view {
        assertEq(handler.healthyLiquidations(), 0, "healthy account liquidated");
        assertEq(handler.missedLiquidations(), 0, "unhealthy account could not be liquidated");
        assertEq(handler.healthViewViolations(), 0, "health views disagree");
    }

    /// A partial liquidation leaves the account at or above maintenance, above the minimum.
    function invariant_PartialLiquidationRestoresMaintenance() public view {
        assertEq(handler.partialHealthViolations(), 0);
    }

    /// A liquidation fills at the close price and costs the trader nothing beyond what
    /// closing the same size would, plus the liquidation fee.
    function invariant_LiquidationNeverWorseThanClose() public view {
        assertEq(handler.worseThanCloseViolations(), 0);
    }

    /// Liquidation payouts never exceed the fees collected plus insurance used for underwater
    /// bounties, and an underwater bounty is only paid from insurance that holds it, never
    /// above 5 USDC or the fee that was due.
    function invariant_LiquidationPayoutsCovered() public view {
        assertEq(handler.liquidationPayoutViolations(), 0);
        assertLe(
            handler.liquidationBountiesPaid(),
            handler.liquidationFees() + handler.insuranceBountiesPaid(),
            "bounties exceed fees and underwater bounties"
        );
    }

    /// Only the creator starts the wind-down, and only once; after it nothing opens, grows or
    /// deposits liquidity; closeExpired is refused before the wind-down period has passed and
    /// afterwards closes in full exactly as the account's own close would, without fees and
    /// without paying the caller.
    function invariant_WindDownRules() public view {
        assertEq(handler.windDownViolations(), 0);
    }

    /// Every run must open and close real positions, take liquidity, and liquidate in part,
    /// in full and underwater, so no invariant above can pass without exercising them.
    function afterInvariant() public view virtual {
        assertGt(handler.trades(), 0, "no successful trade in this run");
        assertGt(handler.closes(), 0, "no successful close in this run");
        assertGt(handler.lpDeposits(), 0, "no liquidity deposit in this run");
        assertGt(handler.partialLiquidations(), 0, "no partial liquidation in this run");
        assertGt(handler.fullLiquidations(), 0, "no full liquidation in this run");
        assertGt(handler.underwaterLiquidations(), 0, "no underwater liquidation in this run");
    }
}

/// @notice Every invariant above, with the wind-down in play: the creator may start it at any
///         point in a run, after which the market is close-only and anyone may close what is
///         left once the wind-down period has passed. The accounting invariants (no value
///         created, vault loss bounded, winners never overpaid, funding zero-sum, exit open)
///         hold across it.
contract PerpMarketWindDownInvariantTest is PerpMarketInvariantTest {
    /// Opens are refused once the wind-down starts, and a run may start it with its first
    /// call, so a long and a short are opened here, through the handler so its checks and
    /// accounting cover them: every run has traded before any wind-down.
    function setUp() public override {
        super.setUp();
        handler.deposit(0, 10_000e6);
        handler.deposit(1, 10_000e6);
        handler.trade(0, 5000e6, true);
        handler.trade(1, 5000e6, false);
        assertEq(handler.trades(), 2, "setUp positions not opened");
        handler.enableWindDown();
    }

    /// Positions leave only through liquidation (and the closes it makes on the way) or
    /// closeExpired, so the book is not emptied before the wind-down period passes.
    function _excludeCalls() internal override {
        bytes4[] memory calls = new bytes4[](2);
        calls[0] = MarketHandler.close.selector;
        calls[1] = MarketHandler.enableWindDown.selector;
        excludeSelector(FuzzSelector(address(handler), calls));
    }

    /// Every run must open real positions, start the wind-down and reach the end of its
    /// period, closing what was left with closeExpired or finding the book already empty.
    function afterInvariant() public view override {
        assertGt(handler.trades(), 0, "no successful trade in this run");
        assertTrue(market.windDownStartedAt() != 0, "wind-down never started");
        assertGt(
            handler.expiredCloses() + handler.expiredEmptyBooks(),
            0,
            "wind-down period never ran out in this run"
        );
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
