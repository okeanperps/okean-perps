// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {SignedMath} from "@openzeppelin/contracts/utils/math/SignedMath.sol";
import {IPriceAdapter, PriceStatus} from "../pricing/IPriceAdapter.sol";
import {IPerpMarket} from "./IPerpMarket.sol";
import {MarketMath} from "./MarketMath.sol";
import {MarketTiers} from "./MarketTiers.sol";
import {MarketVault} from "./MarketVault.sol";

/// @title PerpMarket
/// @notice A perpetual market for one token, margined in USDC on Elysium.
///
///         Every trader trades against the market. Its vault (creator stake and liquidity,
///         see MarketVault) is the counterparty: profit is paid from it, losses, fees and
///         funding go to it, so longs and shorts net inside it and its exposure is only the
///         skew. Every internal movement goes from one recorded balance to another, so the
///         market's USDC always equals all margins plus stake, liquidity, insurance and fees
///         owed.
///
///         Every fill is at the worse price for the trader of the adapter's mark and entry
///         reference. Opens and size increases need a live price whose mark is inside the
///         entry band; reducing and closing are always possible. Every amount rounds against
///         the trader.
///
///         Anyone can liquidate an account whose equity is below maintenance at the mark. The
///         position is cut back to the tier's target first and closed in full only when that
///         is not enough; the cut fills at the trader's own close price and pays a fee shared
///         between the caller and insurance.
///
///         The creator can wind the market down: it turns close-only, and a week later anyone
///         can close any position that is left, as its holder's own close would, without fees.
/// @dev Price reads (including the adapter's permissionless update) happen first, then state
///      changes, then USDC transfers. Every external function that can reach a transfer, or
///      the adapter, is nonReentrant.
contract PerpMarket is IPerpMarket, MarketVault {
    using SafeERC20 for IERC20;

    // Static-analysis scope for this contract:
    // - Funding accrues with time, so taint analysis marks every value derived from it (margins,
    //   sizes, fees) as timestamp-dependent and every equality on those values as dangerous.
    //   Time only scales funding, and a few seconds of sequencer drift moves it by a negligible
    //   amount; no check here depends on a timestamp the sequencer could usefully shift.
    // - The only external call before state changes is the pinned price adapter's update(),
    //   made inside nonReentrant so it cannot re-enter (every path to it, through
    //   _syncAccount, starts at a nonReentrant function). USDC transfers always come last.
    // slither-disable-start timestamp,incorrect-equality,reentrancy-benign,reentrancy-no-eth
    // forge-lint: disable-start(block-timestamp,reentrancy-events,reentrancy-no-eth)

    uint256 public constant BPS = 10_000;
    /// @notice Trading fee on every open and close: 0.06% of notional.
    uint256 public constant TRADING_FEE_BPS = 6;
    /// @notice Smallest open position: 10 USDC of notional.
    uint256 public constant MIN_POSITION_NOTIONAL = 10e6;
    /// @notice Liquidation fee: 1% of the liquidated notional at the mark.
    uint256 public constant LIQUIDATION_FEE_BPS = MarketMath.LIQUIDATION_FEE_BPS;
    /// @notice Most a caller earns from one liquidation's fee: 100 USDC.
    uint256 public constant LIQUIDATION_BOUNTY_CAP = MarketMath.LIQUIDATION_BOUNTY_CAP;
    /// @notice Most paid from insurance for liquidating an account that cannot pay a fee:
    ///         5 USDC, or 1% of the closed notional at the mark when that is lower.
    uint256 public constant UNDERWATER_BOUNTY = MarketMath.UNDERWATER_BOUNTY;
    /// @notice Highest price the market works with: 1e12 USDC per token. A higher mark or
    ///         reference counts as this price, and nothing opens at it, so every product of size
    ///         and price stays far inside 256 bits and exit can never overflow.
    uint256 public constant MAX_PRICE = 1e30;
    /// @notice Largest total size either side can hold: 1e22 whole tokens. Bounds every
    ///         position and every per-side sum; checked on opens only.
    uint256 public constant MAX_SIDE_SIZE = 1e40;

    struct Position {
        int256 size;
        uint256 entryPrice;
        int256 fundingSnapshot;
    }

    struct TradeState {
        int256 s0;
        int256 s1;
        bool buy;
        uint256 absDelta;
        uint256 reduceAbs;
        uint256 openAbs;
        uint256 fill;
        uint256 cap;
        int256 skewBefore;
    }

    IPriceAdapter internal immutable ADAPTER;
    bytes32 internal immutable SOURCE;
    MarketTiers.Tier internal immutable TIER;
    uint256 internal immutable MAX_OPEN_INTEREST;

    uint256 internal immutable MAX_LEVERAGE;
    uint256 internal immutable MAINTENANCE_MARGIN_BPS;
    uint256 internal immutable SKEW_CAP_RATIO_BPS;
    uint256 internal immutable MAX_FUNDING_BPS_PER_HOUR;
    uint256 internal immutable MAX_SKEW_FEE_BPS;
    uint256 internal immutable LIQUIDATION_TARGET_BPS;

    mapping(address account => Position position) internal _positions;
    /// @inheritdoc IPerpMarket
    mapping(address account => uint256 amount) public margin;

    /// @notice Total long size and total short size (both positive).
    uint256 public longSize;
    uint256 public shortSize;

    /// @dev Per side: sum of size times entry price, and sum of size times funding snapshot.
    ///      Together they give traders' total unrealized PnL and pending funding in O(1).
    uint256 internal _longEntrySum;
    uint256 internal _shortEntrySum;
    int256 internal _longSnapSum;
    int256 internal _shortSnapSum;

    /// @notice Cumulative funding paid per token by each side (USDC, 18 decimals).
    int256 public longFundingIndex;
    int256 public shortFundingIndex;
    uint256 public lastFundingTime;

    /// @notice Funding totals, in size times index units: what the crowded side was charged,
    ///         what the thin side and the backing were credited. Charged equals credited.
    uint256 public fundingPaidByCrowded;
    uint256 public fundingToThin;
    uint256 public fundingToBacking;

    /// @param usdc_ USDC on Elysium (6 decimals).
    /// @param adapter_ The market's price adapter; its source is pinned here.
    /// @param tier_ Preset risk tier.
    /// @param maxOpenInterest_ Open-interest cap per side and for skew, in USDC notional.
    /// @param creator_ The market creator, who stakes first-loss capital but never trades.
    /// @param treasury_ Fixed address the treasury's share of fees is paid to.
    constructor(
        IERC20 usdc_,
        IPriceAdapter adapter_,
        MarketTiers.Tier tier_,
        uint256 maxOpenInterest_,
        address creator_,
        address treasury_
    ) MarketVault(usdc_, creator_, treasury_, MarketTiers.params(tier_).minCreatorStake) {
        if (address(adapter_) == address(0)) revert ZeroAddress();
        if (IERC20Metadata(address(usdc_)).decimals() != 6) revert UnsupportedCollateral();
        if (maxOpenInterest_ < MIN_POSITION_NOTIONAL) {
            revert InvalidMaxOpenInterest(maxOpenInterest_);
        }
        MarketTiers.Params memory p = MarketTiers.params(tier_);
        ADAPTER = adapter_;
        SOURCE = adapter_.source();
        TIER = tier_;
        MAX_OPEN_INTEREST = maxOpenInterest_;
        MAX_LEVERAGE = p.maxLeverage;
        MAINTENANCE_MARGIN_BPS = p.maintenanceMarginBps;
        SKEW_CAP_RATIO_BPS = p.skewCapRatioBps;
        MAX_FUNDING_BPS_PER_HOUR = p.maxFundingBpsPerHour;
        MAX_SKEW_FEE_BPS = p.maxSkewFeeBps;
        LIQUIDATION_TARGET_BPS = p.liquidationTargetBps;
        lastFundingTime = block.timestamp;
    }

    // ------------------------------------------------------------------ getters

    function usdc() external view returns (IERC20) {
        return USDC;
    }

    function adapter() external view returns (IPriceAdapter) {
        return ADAPTER;
    }

    /// @notice The pinned price source, passed on every price read.
    function source() external view returns (bytes32) {
        return SOURCE;
    }

    function tier() external view returns (MarketTiers.Tier) {
        return TIER;
    }

    function maxOpenInterest() external view returns (uint256) {
        return MAX_OPEN_INTEREST;
    }

    function creator() external view returns (address) {
        return CREATOR;
    }

    /// @inheritdoc IPerpMarket
    function positions(address account)
        external
        view
        returns (int256 size, uint256 entryPrice, int256 fundingSnapshot)
    {
        Position storage pos = _positions[account];
        return (pos.size, pos.entryPrice, pos.fundingSnapshot);
    }

    /// @inheritdoc IPerpMarket
    function liquidationTargetBps() external view returns (uint256) {
        return LIQUIDATION_TARGET_BPS;
    }

    /// @inheritdoc IPerpMarket
    function openInterestCap() public view returns (uint256) {
        uint256 live = 0;
        try ADAPTER.openInterestCap(SOURCE) returns (bool ok, uint256 cap) {
            live = ok ? cap : 0;
        } catch {}
        return Math.min(MAX_OPEN_INTEREST, live);
    }

    /// @inheritdoc IPerpMarket
    function skewCap() public view returns (uint256) {
        return _skewCap(backing());
    }

    // ------------------------------------------------------------------ margin

    /// @inheritdoc IPerpMarket
    function depositMargin(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _checkMayTrade(msg.sender);
        Prices memory p = _syncAccount(msg.sender);

        margin[msg.sender] += amount;
        emit MarginDeposited(msg.sender, amount);
        USDC.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @inheritdoc IPerpMarket
    function withdrawMargin(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Prices memory p = _syncAccount(msg.sender);

        Position memory pos = _positions[msg.sender];
        uint256 free = _freeMargin(pos, margin[msg.sender], backing(), p);
        if (amount > free) revert WithdrawTooLarge(amount, free);

        margin[msg.sender] -= amount;
        emit MarginWithdrawn(msg.sender, amount);
        USDC.safeTransfer(msg.sender, amount);
    }

    /// @inheritdoc IPerpMarket
    function settleFunding(address account) external nonReentrant {
        _syncAccount(account);
    }

    // ----------------------------------------------------------------- trading

    /// @inheritdoc IPerpMarket
    function trade(int256 sizeDelta, uint256 limitPrice)
        external
        nonReentrant
        returns (TradeResult memory)
    {
        if (sizeDelta == 0) revert ZeroSize();
        _checkMayTrade(msg.sender);
        return _trade(msg.sender, sizeDelta, limitPrice, false);
    }

    /// @inheritdoc IPerpMarket
    function close(uint256 limitPrice) external nonReentrant returns (TradeResult memory) {
        int256 size = _positions[msg.sender].size;
        if (size == 0) revert NoPosition();
        return _trade(msg.sender, -size, limitPrice, false);
    }

    /// @inheritdoc IPerpMarket
    function closeExpired(address account) external nonReentrant {
        uint256 opensAt = closeExpiredOpensAt();
        if (opensAt == 0 || block.timestamp < opensAt) revert WindDownNotExpired(opensAt);
        int256 size = _positions[account].size;
        if (size == 0) revert NoPosition();
        // The holder's own close, with any fill accepted and no fees.
        _trade(account, -size, size > 0 ? 0 : type(uint256).max, true);
        emit PositionExpired(account, msg.sender);
    }

    // ------------------------------------------------------------- liquidation

    /// @inheritdoc IPerpMarket
    function liquidate(address account) external nonReentrant returns (LiquidationResult memory r) {
        Prices memory p = _syncAccount(account);
        if (p.status == PriceStatus.Paused) revert LiquidationsPaused();
        Position storage pos = _positions[account];
        if (pos.size == 0) revert NoPosition();
        (int256 eq, uint256 maint) = _health(pos.size, pos.entryPrice, margin[account], p.mark);
        if (eq >= SafeCast.toInt256(maint)) revert AccountHealthy(eq, maint);

        // Cut back to the target, or close in full if a haircut or a clamped profit would
        // leave the account below maintenance once the fee is paid. The size is settled first
        // and realized once, exactly as a close of that size would be.
        r.price = _worsePrice(pos.size, p);
        uint256 abs = SignedMath.abs(pos.size);
        uint256 cut = _cutSize(eq, pos.size, p.mark, r.price);
        if (cut < abs && !_healthyAfterCut(account, pos, cut, p, r.price)) cut = abs;
        _cut(account, pos, cut, p, r);
        r.sizeLeft = pos.size;
        _chargeLiquidationFee(account, p.mark, r);

        emit PositionChanged(
            account, -r.sizeClosed, r.sizeLeft, pos.entryPrice, r.price, r.realizedPnl, 0, 0
        );
        emit Liquidated(
            account,
            msg.sender,
            r.sizeClosed,
            r.sizeLeft,
            r.price,
            r.realizedPnl,
            r.fee,
            r.bounty,
            r.insuranceBounty
        );
        if (r.bounty > 0) USDC.safeTransfer(msg.sender, r.bounty);
    }

    // ------------------------------------------------------------------- views

    /// @inheritdoc IPerpMarket
    function pendingFunding(address account) public view returns (int256) {
        Position memory pos = _positions[account];
        if (pos.size == 0) return 0;
        (int256 longIdx, int256 shortIdx) = _indexesAt(_viewPrices().mark);
        int256 idx = pos.size > 0 ? longIdx : shortIdx;
        return MarketMath.fundingOwed(SignedMath.abs(pos.size), idx - pos.fundingSnapshot);
    }

    /// @inheritdoc IPerpMarket
    function withdrawable(address account) external view returns (uint256) {
        Prices memory p = _viewPrices();
        Position memory pos = _positions[account];
        (uint256 m, uint256 b) = _afterFundingOf(account);
        return _freeMargin(pos, m, b, p);
    }

    /// @inheritdoc IPerpMarket
    function equity(address account) external view returns (int256 eq) {
        (eq,) = _healthNow(account, _viewPrices().mark);
    }

    /// @inheritdoc IPerpMarket
    function maintenanceMargin(address account) external view returns (uint256 maint) {
        (, maint) = _healthNow(account, _viewPrices().mark);
    }

    /// @inheritdoc IPerpMarket
    function isLiquidatable(address account) external view returns (bool) {
        if (_positions[account].size == 0) return false;
        Prices memory p = _viewPrices();
        if (p.status == PriceStatus.Paused) return false;
        (int256 eq, uint256 maint) = _healthNow(account, p.mark);
        return eq < SafeCast.toInt256(maint);
    }

    /// @inheritdoc IPerpMarket
    function maxLeverageBps(bool long) external view returns (uint256) {
        return _leverageBps(long, _viewPrices().mark, _skewCap(backing()));
    }

    /// @inheritdoc IPerpMarket
    function fundingRate() external view returns (int256) {
        uint256 l = longSize;
        uint256 s = shortSize;
        if (l == s) return 0;
        // The index move _accrue would make over one hour at a price of 1e18: the hourly
        // rate as a share of price.
        int256 rate = SafeCast.toInt256(
            MarketMath.fundingIndexDelta(
                1e18,
                MAX_FUNDING_BPS_PER_HOUR,
                1 hours,
                _skewNotional(_viewPrices().mark),
                _skewCap(backing())
            )
        );
        return l > s ? rate : -rate;
    }

    /// @inheritdoc IPerpMarket
    function liquidationPrice(address account) external view returns (bool ok, uint256 price) {
        Position memory pos = _positions[account];
        (uint256 m,) = _afterFundingOf(account);
        return _liquidationPrice(pos.size, pos.entryPrice, m);
    }

    /// @inheritdoc IPerpMarket
    function liquidationPriceFor(int256 size, uint256 entry, uint256 margin_)
        external
        view
        returns (bool ok, uint256 price)
    {
        return _liquidationPrice(size, entry, margin_);
    }

    // -------------------------------------------------------------- internals

    /// @dev Reads prices, accrues funding to now and settles `account`'s.
    function _syncAccount(address account) internal returns (Prices memory p) {
        p = _readPrices();
        _accrue(p.mark);
        _settle(account);
    }

    /// @dev Equity (margin plus unrealized PnL at the mark: gains rounded down, losses up) and
    ///      maintenance margin (notional at the mark times the tier's rate, rounded up). The
    ///      one health rule for liquidations and the views.
    function _health(int256 size, uint256 entry, uint256 m, uint256 mark)
        internal
        view
        returns (int256 eq, uint256 maint)
    {
        eq = SafeCast.toInt256(m) + MarketMath.pnl(size, entry, mark);
        uint256 n = MarketMath.notional(SignedMath.abs(size), mark, Math.Rounding.Ceil);
        maint = Math.mulDiv(n, MAINTENANCE_MARGIN_BPS, BPS, Math.Rounding.Ceil);
    }

    /// @dev Health with margin as settling the account's funding now would leave it.
    function _healthNow(address account, uint256 mark) internal view returns (int256, uint256) {
        Position memory pos = _positions[account];
        (uint256 m,) = _afterFundingOf(account);
        return _health(pos.size, pos.entryPrice, m, mark);
    }

    /// @dev Size to cut so equity is back at the target after the fee and a fill at `fill`;
    ///      the whole position when that cut is not partial or would leave less than the
    ///      minimum position.
    function _cutSize(int256 eq, int256 size, uint256 mark, uint256 fill)
        internal
        view
        returns (uint256)
    {
        uint256 abs = SignedMath.abs(size);
        uint256 n = MarketMath.notional(abs, mark, Math.Rounding.Ceil);
        uint256 cost = MarketMath.LIQUIDATION_FEE_BPS + MarketMath.slippageBps(mark, fill);
        uint256 cutN = MarketMath.liquidationCut(eq, n, LIQUIDATION_TARGET_BPS, cost);
        if (cutN >= n) return abs;
        uint256 cut = Math.mulDiv(cutN, MarketMath.SCALE, mark, Math.Rounding.Ceil);
        if (cut >= abs) return abs;
        uint256 left = MarketMath.notional(abs - cut, mark, Math.Rounding.Floor);
        return left < MIN_POSITION_NOTIONAL ? abs : cut;
    }

    /// @dev Whether cutting `amount` at `fill` leaves the account at or above maintenance
    ///      after the fee, with profit clamped and paid under the haircut exactly as _cut
    ///      would pay it. Changes nothing.
    function _healthyAfterCut(
        address account,
        Position storage pos,
        uint256 amount,
        Prices memory p,
        uint256 fill
    ) internal view returns (bool) {
        int256 closed = pos.size > 0 ? SafeCast.toInt256(amount) : -SafeCast.toInt256(amount);
        int256 pnl = MarketMath.pnl(closed, pos.entryPrice, fill);
        uint256 m = margin[account];
        if (pnl > 0 && !_profitClamped(p)) {
            uint256 b = creatorStake + lpAssets + insurance;
            m += MarketMath.haircutPayout(SignedMath.abs(pnl), b, traderClaims());
        } else if (pnl < 0) {
            uint256 loss = SignedMath.abs(pnl);
            m = m > loss ? m - loss : 0;
        }
        m -= Math.min(_liquidationFee(closed, p.mark), m);
        (int256 eq, uint256 maint) = _health(pos.size - closed, pos.entryPrice, m, p.mark);
        return eq >= SafeCast.toInt256(maint);
    }

    /// @dev Closes `amount` of the account's position at `r.price`, realizing its PnL as a
    ///      close would: losses in full, profit through the haircut and clamped to zero when
    ///      the price is not live or the reference cannot be read.
    function _cut(
        address account,
        Position storage pos,
        uint256 amount,
        Prices memory p,
        LiquidationResult memory r
    ) internal {
        int256 closed = pos.size > 0 ? SafeCast.toInt256(amount) : -SafeCast.toInt256(amount);
        TradeState memory t = _newTradeState(pos.size, -closed);
        t.fill = r.price;
        int256 pnl = MarketMath.pnl(closed, pos.entryPrice, r.price);
        if (pnl > 0 && _profitClamped(p)) pnl = 0;
        r.realizedPnl += pnl;
        r.profitPaid += _applyPnl(account, pnl);
        r.sizeClosed += closed;
        _setPosition(pos, t);
    }

    function _liquidationFee(int256 sizeClosed, uint256 mark) internal pure returns (uint256) {
        uint256 n = MarketMath.notional(SignedMath.abs(sizeClosed), mark, Math.Rounding.Ceil);
        return MarketMath.liquidationFee(n);
    }

    /// @dev Takes the fee from what margin is left, credits insurance, and sets the caller's
    ///      bounty: its share of the fee, or, when no fee could be charged, the underwater
    ///      bounty from insurance: the fee that was due (1% of the closed notional at the
    ///      mark), at most 5 USDC, so a dust position never pays out more than its own fee.
    function _chargeLiquidationFee(address account, uint256 mark, LiquidationResult memory r)
        internal
    {
        uint256 m = margin[account];
        uint256 due = _liquidationFee(r.sizeClosed, mark);
        r.fee = Math.min(due, m);
        margin[account] = m - r.fee;
        (uint256 bounty, uint256 toInsurance) = MarketMath.splitLiquidationFee(r.fee);
        _creditInsurance(toInsurance);
        if (r.fee == 0) {
            r.insuranceBounty = _takeFromInsurance(Math.min(MarketMath.UNDERWATER_BOUNTY, due));
            bounty = r.insuranceBounty;
        }
        r.bounty = bounty;
    }

    /// @param feeFree For closeExpired: a full close that charges no trading or skew fee.
    function _trade(address account, int256 delta, uint256 limitPrice, bool feeFree)
        internal
        returns (TradeResult memory r)
    {
        Prices memory p = _syncAccount(account);

        Position storage pos = _positions[account];
        TradeState memory t = _newTradeState(pos.size, delta);

        if (t.openAbs > 0) {
            if (windDownStartedAt != 0) revert WindingDown();
            if (p.status != PriceStatus.Live) revert PriceNotLive(p.status);
            if (!p.inRange) revert PriceOutOfRange();
            if (!p.band) revert MarkOutsideEntryBand();
            if (!p.refOk) revert ReferenceUnavailable();
            if (creatorStake < MIN_CREATOR_STAKE) {
                revert CreatorStakeBelowMinimum(creatorStake, MIN_CREATOR_STAKE);
            }
        }

        t.fill = p.refOk ? (t.buy ? Math.max(p.mark, p.ref) : Math.min(p.mark, p.ref)) : p.mark;
        if (t.buy ? t.fill > limitPrice : t.fill < limitPrice) {
            revert SlippageExceeded(t.fill, limitPrice);
        }
        t.cap = _skewCap(backing());
        t.skewBefore = _signedSkew();
        r.fillPrice = t.fill;

        // 1. Realize PnL on the reduced part. No profit unless the price is live and the
        //    reference can be read; losses are always realized.
        if (t.reduceAbs > 0) {
            int256 reduced = SafeCast.toInt256(t.reduceAbs);
            int256 closed = t.s0 > 0 ? reduced : -reduced;
            r.realizedPnl = MarketMath.pnl(closed, pos.entryPrice, t.fill);
            if (r.realizedPnl > 0 && _profitClamped(p)) r.realizedPnl = 0;
            r.profitPaid = _applyPnl(account, r.realizedPnl);
        }

        // 2. Update the position and open interest.
        _setPosition(pos, t);

        // 3. Fees, in favour of the market. A trade with an opening part must afford them in
        //    full and pass every opening check; a pure reduce pays what the margin holds.
        (uint256 tradingFee, uint256 skewFee, bool widened) = _fees(t, p.mark);
        if (t.openAbs > 0) {
            _checkOpen(account, pos, t, p, widened, tradingFee + skewFee);
            r.tradingFee = tradingFee;
            r.skewFee = skewFee;
        } else if (!feeFree) {
            if (t.s1 != 0) _checkMinimum(t.s1, t.fill);
            r.tradingFee = Math.min(tradingFee, margin[account]);
            r.skewFee = Math.min(skewFee, margin[account] - r.tradingFee);
        }
        margin[account] -= r.tradingFee + r.skewFee;
        _distributeTradingFee(r.tradingFee);
        _vaultGain(r.skewFee);

        emit PositionChanged(
            account, delta, pos.size, pos.entryPrice, t.fill, r.realizedPnl, r.tradingFee, r.skewFee
        );
    }

    /// @dev Splits a trade into the part that reduces the current position and the part that
    ///      opens or adds to one. Prices and caps are filled in by the caller.
    function _newTradeState(int256 s0, int256 delta) internal pure returns (TradeState memory) {
        bool buy = delta > 0;
        uint256 absDelta = SignedMath.abs(delta);
        uint256 reduceAbs =
            (s0 != 0 && (s0 > 0) != buy) ? Math.min(absDelta, SignedMath.abs(s0)) : 0;
        return TradeState({
            s0: s0,
            s1: s0 + delta,
            buy: buy,
            absDelta: absDelta,
            reduceAbs: reduceAbs,
            openAbs: absDelta - reduceAbs,
            fill: 0,
            cap: 0,
            skewBefore: 0
        });
    }

    /// @dev Trading fee on the whole trade, and skew fee on the part that widened the skew.
    function _fees(TradeState memory t, uint256 mark)
        internal
        view
        returns (uint256 tradingFee, uint256 skewFee, bool widened)
    {
        int256 skewAfter = _signedSkew();
        uint256 toN = MarketMath.notional(SignedMath.abs(skewAfter), mark, Math.Rounding.Ceil);
        // When the skew changes sign, the widening part starts from zero.
        uint256 fromN = (t.skewBefore == 0 || (t.skewBefore > 0) == (skewAfter > 0))
            ? MarketMath.notional(SignedMath.abs(t.skewBefore), mark, Math.Rounding.Ceil)
            : 0;
        tradingFee = MarketMath.tradingFee(t.absDelta, t.fill, TRADING_FEE_BPS);
        skewFee = MarketMath.skewFee(fromN, toN, t.cap, MAX_SKEW_FEE_BPS);
        widened = toN > fromN;
    }

    function _setPosition(Position storage pos, TradeState memory t) internal {
        _removeAggregates(pos);
        if (t.s0 > 0) longSize -= SignedMath.abs(t.s0);
        else if (t.s0 < 0) shortSize -= SignedMath.abs(t.s0);
        if (t.s1 > 0) longSize += SignedMath.abs(t.s1);
        else if (t.s1 < 0) shortSize += SignedMath.abs(t.s1);

        if (t.s1 == 0) {
            pos.entryPrice = 0;
            pos.fundingSnapshot = 0;
        } else if (t.openAbs == 0) {
            // Pure reduce: entry price unchanged.
        } else if (t.s0 == 0 || t.reduceAbs > 0) {
            // New position, or the new side of a flip.
            pos.entryPrice = t.fill;
            pos.fundingSnapshot = t.s1 > 0 ? longFundingIndex : shortFundingIndex;
        } else {
            pos.entryPrice = MarketMath.averageEntry(
                SignedMath.abs(t.s0), pos.entryPrice, t.openAbs, t.fill, t.s0 > 0
            );
        }
        pos.size = t.s1;
        _addAggregates(pos);
    }

    function _removeAggregates(Position storage pos) internal {
        int256 size = pos.size;
        if (size == 0) return;
        uint256 abs = SignedMath.abs(size);
        if (size > 0) {
            _longEntrySum -= abs * pos.entryPrice;
            _longSnapSum -= SafeCast.toInt256(abs) * pos.fundingSnapshot;
        } else {
            _shortEntrySum -= abs * pos.entryPrice;
            _shortSnapSum -= SafeCast.toInt256(abs) * pos.fundingSnapshot;
        }
    }

    function _addAggregates(Position storage pos) internal {
        int256 size = pos.size;
        if (size == 0) return;
        uint256 abs = SignedMath.abs(size);
        if (size > 0) {
            _longEntrySum += abs * pos.entryPrice;
            _longSnapSum += SafeCast.toInt256(abs) * pos.fundingSnapshot;
        } else {
            _shortEntrySum += abs * pos.entryPrice;
            _shortSnapSum += SafeCast.toInt256(abs) * pos.fundingSnapshot;
        }
    }

    /// @dev Checks for a trade with an opening part: side size, open-interest caps (the
    ///      effective cap, per side, and for skew when it widens), skew cap, minimum size, and
    ///      initial margin with leverage stepped down on the crowded side.
    function _checkOpen(
        address account,
        Position storage pos,
        TradeState memory t,
        Prices memory p,
        bool widened,
        uint256 fees
    ) internal view {
        uint256 side = t.s1 > 0 ? longSize : shortSize;
        if (side > MAX_SIDE_SIZE) revert SideSizeExceeded(side, MAX_SIDE_SIZE);
        uint256 skewAfterN = _skewNotional(p.mark);
        uint256 oiCap = openInterestCap();
        uint256 sideN =
            MarketMath.notional(t.s1 > 0 ? longSize : shortSize, p.mark, Math.Rounding.Ceil);
        if (sideN > oiCap) revert OpenInterestCapExceeded(sideN, oiCap);
        if (widened && skewAfterN > oiCap) revert OpenInterestCapExceeded(skewAfterN, oiCap);
        if (widened && skewAfterN > t.cap) revert SkewCapExceeded(skewAfterN, t.cap);
        _checkMinimum(t.s1, t.fill);

        uint256 required = _initialMargin(t.s1, Math.max(p.mark, t.fill), p.mark, t.cap);

        uint256 m = margin[account];
        if (m < fees) revert InsufficientMargin(required, 0);
        uint256 available = _lossAdjusted(m - fees, pos.size, pos.entryPrice, p);
        if (available < required) revert InsufficientMargin(required, available);
    }

    function _checkMinimum(int256 size, uint256 fill) internal pure {
        uint256 n = MarketMath.notional(SignedMath.abs(size), fill, Math.Rounding.Floor);
        if (n < MIN_POSITION_NOTIONAL) revert PositionBelowMinimum(n);
    }

    /// @dev Margin that can leave the account: equity with unrealized loss counted at the
    ///      worse price and unrealized profit ignored, above initial margin; never more than
    ///      the margin itself.
    function _freeMargin(Position memory pos, uint256 m, uint256 b, Prices memory p)
        internal
        view
        returns (uint256)
    {
        if (pos.size == 0) return m;
        uint256 eq = _lossAdjusted(m, pos.size, pos.entryPrice, p);
        uint256 required = _initialMargin(
            pos.size, Math.max(p.mark, _worsePrice(pos.size, p)), p.mark, _skewCap(b)
        );
        return eq > required ? Math.min(eq - required, m) : 0;
    }

    /// @dev Initial margin for `size` valued at `price`, at the current skew: full tier
    ///      leverage for the thin side, stepped down towards 1x at the skew cap for the
    ///      crowded side.
    function _initialMargin(int256 size, uint256 price, uint256 mark, uint256 cap)
        internal
        view
        returns (uint256)
    {
        uint256 n = MarketMath.notional(SignedMath.abs(size), price, Math.Rounding.Ceil);
        return MarketMath.requiredMargin(n, _leverageBps(size > 0, mark, cap));
    }

    /// @dev Largest leverage (bps) for the long or short side at the current skew: full tier
    ///      leverage for the thin side or an empty book, stepped down towards 1x at `cap` for
    ///      the crowded side.
    function _leverageBps(bool long, uint256 mark, uint256 cap) internal view returns (uint256) {
        int256 skew = _signedSkew();
        if (skew == 0 || (skew > 0) != long) return MAX_LEVERAGE * BPS;
        return MarketMath.maxLeverageBps(MAX_LEVERAGE, _skewNotional(mark), cap);
    }

    /// @dev The mark at which a position of `size` entered at `entry` with margin `m` turns
    ///      liquidatable under _health, from `m + pnl = notional * maintenance`: a long is
    ///      liquidatable below `(size * entry - m * SCALE) / (size * (1 - maintenance))`, a
    ///      short above `(size * entry + m * SCALE) / (size * (1 + maintenance))`. Returns the
    ///      nearest whole price strictly past that boundary, where _health's own rounding
    ///      (losses up, maintenance up) can only make the account less healthy, so the account
    ///      is liquidatable there. ok = false with no position, for a long whose margin covers
    ///      its whole entry notional, or when the price would exceed MAX_PRICE.
    function _liquidationPrice(int256 size, uint256 entry, uint256 m)
        internal
        view
        returns (bool ok, uint256 price)
    {
        if (size == 0) return (false, 0);
        uint256 abs = SignedMath.abs(size);
        uint256 cover = m * MarketMath.SCALE;
        uint256 owed = abs * entry;
        if (size > 0) {
            if (owed <= cover) return (false, 0);
            uint256 den = abs * (BPS - MAINTENANCE_MARGIN_BPS);
            // Largest whole price strictly below the boundary.
            price = Math.mulDiv(owed - cover, BPS, den, Math.Rounding.Ceil) - 1;
        } else {
            uint256 den = abs * (BPS + MAINTENANCE_MARGIN_BPS);
            // Smallest whole price strictly above the boundary.
            price = Math.mulDiv(owed + cover, BPS, den) + 1;
        }
        if (price == 0 || price > MAX_PRICE) return (false, 0);
        return (true, price);
    }

    function _skewNotional(uint256 mark) internal view returns (uint256) {
        uint256 l = longSize;
        uint256 s = shortSize;
        return MarketMath.notional(l > s ? l - s : s - l, mark, Math.Rounding.Ceil);
    }

    /// @dev `m` plus the position's unrealized PnL at the worse price, if that is a loss.
    function _lossAdjusted(uint256 m, int256 size, uint256 entry, Prices memory p)
        internal
        pure
        returns (uint256)
    {
        if (size == 0) return m;
        int256 upnl = MarketMath.pnl(size, entry, _worsePrice(size, p));
        if (upnl >= 0) return m;
        uint256 loss = SignedMath.abs(upnl);
        return m > loss ? m - loss : 0;
    }

    /// @dev True when a close realizes no profit: a mark that is not live may be minutes old,
    ///      and without the reference the fill cannot be checked against the pool.
    function _profitClamped(Prices memory p) internal pure returns (bool) {
        return p.status != PriceStatus.Live || !p.refOk;
    }

    /// @dev The price at which `size` would close worst for its holder.
    function _worsePrice(int256 size, Prices memory p) internal pure returns (uint256) {
        if (!p.refOk) return p.mark;
        return size > 0 ? Math.min(p.mark, p.ref) : Math.max(p.mark, p.ref);
    }

    /// @dev Profit is paid by the vault, under a haircut if claims exceed what can pay them;
    ///      a loss is taken from margin. Returns the profit paid.
    function _applyPnl(address account, int256 pnl) internal returns (uint256 paid) {
        if (pnl > 0) {
            paid = _payProfit(account, SignedMath.abs(pnl));
            margin[account] += paid;
        } else if (pnl < 0) {
            _debit(account, SignedMath.abs(pnl));
        }
    }

    /// @dev Moves `amount` from the account's margin to the vault; any part the margin cannot
    ///      cover is bad debt and goes down the loss order, so no margin goes below zero.
    function _debit(address account, uint256 amount) internal {
        uint256 m = margin[account];
        uint256 taken = Math.min(amount, m);
        margin[account] = m - taken;
        _vaultGain(taken);
        if (amount > taken) _absorbBadDebt(account, amount - taken);
    }

    /// @dev Brings both funding indexes up to now.
    function _accrue(uint256 mark) internal {
        uint256 dt = block.timestamp - lastFundingTime;
        if (dt == 0) return;
        lastFundingTime = block.timestamp;

        uint256 l = longSize;
        uint256 s = shortSize;
        if (l == s) return;
        uint256 skewAbs = l > s ? l - s : s - l;
        uint256 skewN = MarketMath.notional(skewAbs, mark, Math.Rounding.Ceil);
        uint256 delta = MarketMath.fundingIndexDelta(
            mark, MAX_FUNDING_BPS_PER_HOUR, dt, skewN, _skewCap(backing())
        );
        if (delta == 0) return;

        // The crowded side's index rises and the thin side's falls by the same amount per
        // token; the backing is credited the difference.
        if (l > s) {
            longFundingIndex += SafeCast.toInt256(delta);
            shortFundingIndex -= SafeCast.toInt256(delta);
            fundingPaidByCrowded += delta * l;
            fundingToThin += delta * s;
        } else {
            shortFundingIndex += SafeCast.toInt256(delta);
            longFundingIndex -= SafeCast.toInt256(delta);
            fundingPaidByCrowded += delta * s;
            fundingToThin += delta * l;
        }
        fundingToBacking += delta * skewAbs;
    }

    /// @dev Settles an account's funding against the vault. Debts round up and are capped at
    ///      margin (the rest is bad debt); credits round down and are paid by the vault, then
    ///      insurance, as far as they hold.
    function _settle(address account) internal {
        Position storage pos = _positions[account];
        if (pos.size == 0) return;
        int256 idx = pos.size > 0 ? longFundingIndex : shortFundingIndex;
        uint256 abs = SignedMath.abs(pos.size);
        int256 owed = MarketMath.fundingOwed(abs, idx - pos.fundingSnapshot);
        if (pos.size > 0) _longSnapSum += SafeCast.toInt256(abs) * (idx - pos.fundingSnapshot);
        else _shortSnapSum += SafeCast.toInt256(abs) * (idx - pos.fundingSnapshot);
        pos.fundingSnapshot = idx;
        if (owed == 0) return;
        if (owed > 0) {
            _debit(account, SignedMath.abs(owed));
        } else {
            margin[account] += _vaultPay(SignedMath.abs(owed));
        }
        emit FundingSettled(account, owed);
    }

    /// @dev Margin and backing after settling `owed`, without writing anything: a debt moves
    ///      margin to the backing, with insurance covering what margin cannot; a credit is
    ///      paid from backing, then insurance.
    function _afterFunding(uint256 m, uint256 b, uint256 ins, int256 owed)
        internal
        pure
        returns (uint256, uint256)
    {
        uint256 amount = SignedMath.abs(owed);
        if (owed > 0) {
            uint256 taken = Math.min(amount, m);
            uint256 fromInsurance = Math.min(amount - taken, ins);
            return (m - taken, b + taken + fromInsurance);
        }
        uint256 fromBacking = Math.min(amount, b);
        uint256 fromIns = Math.min(amount - fromBacking, ins);
        return (m + fromBacking + fromIns, b - fromBacking);
    }

    /// @dev `account`'s margin and the backing as settling its funding now would leave them.
    function _afterFundingOf(address account) internal view returns (uint256, uint256) {
        return _afterFunding(margin[account], backing(), insurance, pendingFunding(account));
    }

    /// @dev Funding indexes as they would be after accruing to now at `mark`.
    function _indexesAt(uint256 mark) internal view returns (int256 longIdx, int256 shortIdx) {
        longIdx = longFundingIndex;
        shortIdx = shortFundingIndex;
        uint256 dt = block.timestamp - lastFundingTime;
        uint256 l = longSize;
        uint256 s = shortSize;
        if (dt == 0 || l == s) return (longIdx, shortIdx);
        uint256 skewAbs = l > s ? l - s : s - l;
        uint256 skewN = MarketMath.notional(skewAbs, mark, Math.Rounding.Ceil);
        int256 delta = SafeCast.toInt256(
            MarketMath.fundingIndexDelta(
                mark, MAX_FUNDING_BPS_PER_HOUR, dt, skewN, _skewCap(backing())
            )
        );
        if (l > s) return (longIdx + delta, shortIdx - delta);
        return (longIdx - delta, shortIdx + delta);
    }

    function _signedSkew() internal view returns (int256) {
        return SafeCast.toInt256(longSize) - SafeCast.toInt256(shortSize);
    }

    function _skewCap(uint256 b) internal view returns (uint256) {
        return Math.mulDiv(b, SKEW_CAP_RATIO_BPS, BPS);
    }

    function _checkMayTrade(address account) internal view {
        if (isBacker[account] || account == CREATOR) revert SelfTrade(account);
    }

    // ---------------------------------------------------------- vault hooks

    function _sync() internal override returns (Prices memory p) {
        p = _readPrices();
        _accrue(p.mark);
    }

    function _traderClaim(bool forWithdrawal) internal view override returns (int256) {
        Prices memory p = _viewPrices();
        uint256 price = p.mark;
        if (p.refOk && longSize != shortSize) {
            // Traders' PnL rises with the price when they are net long.
            bool rises = longSize > shortSize;
            bool high = forWithdrawal == rises;
            price = high ? Math.max(p.mark, p.ref) : Math.min(p.mark, p.ref);
        }
        return _claimAt(price, p.mark, forWithdrawal);
    }

    function _claimAtMark() internal view override returns (int256) {
        uint256 mark = _viewPrices().mark;
        return _claimAt(mark, mark, true);
    }

    /// @dev Traders' total unrealized PnL at `price`, minus the funding they owe at `mark`.
    function _claimAt(uint256 price, uint256 mark, bool roundUp) internal view returns (int256) {
        int256 l = SafeCast.toInt256(longSize);
        int256 s = SafeCast.toInt256(shortSize);
        int256 px = SafeCast.toInt256(price);
        int256 upnl = (l * px - SafeCast.toInt256(_longEntrySum))
            + (SafeCast.toInt256(_shortEntrySum) - s * px);
        (int256 longIdx, int256 shortIdx) = _indexesAt(mark);
        int256 owed = (l * longIdx - _longSnapSum) + (s * shortIdx - _shortSnapSum);
        return _toUsdc(upnl - owed, roundUp);
    }

    function _requiredBacking() internal view override returns (uint256) {
        uint256 skewN = _skewNotional(_viewPrices().mark);
        return Math.mulDiv(skewN, BPS, SKEW_CAP_RATIO_BPS, Math.Rounding.Ceil);
    }

    function _openInterestNotional() internal view override returns (uint256) {
        uint256 mark = _viewPrices().mark;
        return MarketMath.notional(longSize, mark, Math.Rounding.Floor)
            + MarketMath.notional(shortSize, mark, Math.Rounding.Floor);
    }

    function _hasOpenInterest() internal view override returns (bool) {
        return longSize != 0 || shortSize != 0;
    }

    function _isTrader(address account) internal view override returns (bool) {
        return margin[account] != 0 || _positions[account].size != 0;
    }

    /// @dev Tries the adapter's update, then reads mark, status, entry band and reference with
    ///      the pinned source. A failing update or reference read never blocks a close.
    function _readPrices() internal returns (Prices memory p) {
        // Whether the update was accepted does not matter: the mark is read right after.
        // slither-disable-next-line unused-return
        try ADAPTER.update() {} catch {}
        return _viewPrices();
    }

    /// @dev Prices above MAX_PRICE count as MAX_PRICE, and mark the prices out of range for
    ///      opens.
    function _viewPrices() internal view returns (Prices memory p) {
        (p.mark, p.status) = ADAPTER.markPrice(SOURCE);
        try ADAPTER.markWithinEntryBand(SOURCE) returns (bool band) {
            p.band = band;
        } catch {}
        try ADAPTER.entryReference(SOURCE) returns (bool ok, uint256 ref) {
            p.refOk = ok && ref != 0;
            p.ref = Math.min(ref, MAX_PRICE);
        } catch {}
        p.inRange = p.mark < MAX_PRICE && (!p.refOk || p.ref < MAX_PRICE);
        p.mark = Math.min(p.mark, MAX_PRICE);
    }

    // forge-lint: disable-end(block-timestamp,reentrancy-events,reentrancy-no-eth)
    // slither-disable-end timestamp,incorrect-equality,reentrancy-benign,reentrancy-no-eth
}
