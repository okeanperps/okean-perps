// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {PriceStatus} from "../pricing/IPriceAdapter.sol";
import {IMarketVault} from "./IMarketVault.sol";

/// @title IPerpMarket
/// @notice One perpetual market: USDC margin, one net position per account, priced by one
///         pinned price adapter. Every trader trades against the market; its vault (creator
///         stake and liquidity) is the counterparty for profit, loss, funding and fees.
/// @dev Sizes are whole tokens with 18 decimals (positive long, negative short), prices are
///      USDC per token with 18 decimals, amounts are native USDC units.
interface IPerpMarket is IMarketVault {
    struct TradeResult {
        /// Price the trade filled at: the worse for the trader of mark and entry reference.
        uint256 fillPrice;
        /// PnL realized on the reduced part, after any clamp, before any haircut.
        int256 realizedPnl;
        /// Profit actually paid: realizedPnl, or less under a haircut. Zero for a loss.
        uint256 profitPaid;
        /// Trading fee charged.
        uint256 tradingFee;
        /// Skew fee charged.
        uint256 skewFee;
    }

    struct LiquidationResult {
        /// Size taken off, signed like the position (positive when a long was cut).
        int256 sizeClosed;
        /// Size the account holds afterwards; zero after a full close.
        int256 sizeLeft;
        /// Price the cut filled at: the price the trader's own close would get.
        uint256 price;
        /// PnL realized on the cut, after any clamp, before any haircut.
        int256 realizedPnl;
        /// Profit actually paid: realizedPnl, or less under a haircut. Zero for a loss.
        uint256 profitPaid;
        /// Liquidation fee taken from the account's margin.
        uint256 fee;
        /// Paid to the caller: its share of the fee, or the underwater bounty.
        uint256 bounty;
        /// Part of the bounty paid from insurance (the underwater bounty), else zero.
        uint256 insuranceBounty;
    }

    error UnsupportedCollateral();
    error InvalidMaxOpenInterest(uint256 maxOpenInterest);
    error ZeroSize();
    error NoPosition();
    error PriceNotLive(PriceStatus status);
    error MarkOutsideEntryBand();
    error ReferenceUnavailable();
    error SlippageExceeded(uint256 fillPrice, uint256 limitPrice);
    error OpenInterestCapExceeded(uint256 notional, uint256 maxOpenInterest);
    error SkewCapExceeded(uint256 skewNotional, uint256 skewCap);
    error InsufficientMargin(uint256 required, uint256 available);
    error PositionBelowMinimum(uint256 notional);
    error WithdrawTooLarge(uint256 requested, uint256 available);
    error CreatorStakeBelowMinimum(uint256 stake, uint256 minimum);
    error LiquidationsPaused();
    error AccountHealthy(int256 equity, uint256 maintenance);
    error PriceOutOfRange();
    error SideSizeExceeded(uint256 size, uint256 maxSize);
    /// closeExpired is not open yet; opensAt is zero before the wind-down has started.
    error WindDownNotExpired(uint256 opensAt);

    event MarginDeposited(address indexed account, uint256 amount);
    event MarginWithdrawn(address indexed account, uint256 amount);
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
    event FundingSettled(address indexed account, int256 owed);
    /// `caller` closed `account`'s position with closeExpired. The PositionChanged just before
    /// it in the same transaction carries the size, price and PnL.
    event PositionExpired(address indexed account, address indexed caller);
    event Liquidated(
        address indexed account,
        address indexed liquidator,
        int256 sizeClosed,
        int256 sizeLeft,
        uint256 price,
        int256 realizedPnl,
        uint256 fee,
        uint256 bounty,
        uint256 insuranceBounty
    );

    /// @notice Adds USDC margin to the caller's account.
    function depositMargin(uint256 amount) external;

    /// @notice Withdraws free margin: what keeps equity, with unrealized profit ignored and
    ///         unrealized loss counted at the worse price, at or above initial margin.
    function withdrawMargin(uint256 amount) external;

    /// @notice Opens, increases, reduces or flips the caller's position by `sizeDelta`.
    /// @param limitPrice Highest fill accepted for a buy, lowest for a sell.
    function trade(int256 sizeDelta, uint256 limitPrice) external returns (TradeResult memory);

    /// @notice Closes the caller's whole position. Allowed in every price state.
    function close(uint256 limitPrice) external returns (TradeResult memory);

    /// @notice Closes `account`'s whole position exactly as its own close would, at the price
    ///         worse for it, with profit paid under the haircut and clamped when the price is
    ///         not live, but with no trading or skew fee and no bounty. Anyone may call it, from
    ///         closeExpiredOpensAt() on; reverts before the wind-down has started or before then.
    ///         Emits PositionChanged and PositionExpired.
    function closeExpired(address account) external;

    /// @notice Brings `account`'s funding up to date. Anyone may call it.
    function settleFunding(address account) external;

    /// @notice Liquidates `account` if its equity is below maintenance at the mark, after
    ///         settling its funding. Anyone may call it, the account itself included; runs in
    ///         every price state except paused.
    ///
    ///         The position is cut back to the tier's liquidation target (equity as a share
    ///         of what is left), or closed in full when no partial cut is enough or the rest
    ///         would be under the minimum position. The cut fills at the price the trader's
    ///         own close would get, with the same profit clamp, and pays a 1% fee on the cut
    ///         notional at the mark instead of trading and skew fees, capped at the margin
    ///         left. Half the fee, up to 100 USDC, goes to the caller, the rest to insurance.
    ///         When no fee can be charged, the caller is paid the lower of 5 USDC and 1% of the
    ///         closed notional at the mark from insurance, if it holds that after covering the
    ///         account's bad debt.
    function liquidate(address account) external returns (LiquidationResult memory);

    /// @notice True when liquidate(account) would succeed now: a position, a price that is
    ///         not paused, and equity below maintenance.
    function isLiquidatable(address account) external view returns (bool);

    /// @notice Largest leverage, in basis points (10,000 = 1x), an open on the long or short
    ///         side gets at the current skew: the tier's maximum for the thin side or an empty
    ///         book, stepping down towards 1x at the skew cap for the crowded side. A trade
    ///         that widens the skew is checked at the skew after it.
    function maxLeverageBps(bool long) external view returns (uint256);

    /// @notice Current funding rate per hour as a share of price, 1e18 = 100%, from the same
    ///         maths as the funding index. Positive: longs pay shorts and the vault; negative:
    ///         shorts pay. Zero on a balanced book. Funding accrues per second at this rate
    ///         while the skew and backing stay as they are.
    function fundingRate() external view returns (int256);

    /// @notice The mark at which `account` becomes liquidatable, with its funding settled to
    ///         now at the current mark: liquidatable at or below it for a long, at or above it
    ///         for a short. Moves as funding accrues and margin changes. Does not include the
    ///         1% liquidation fee, charged after the trigger, nor the pause: no liquidation
    ///         runs while the price is paused. ok = false with no position, for a long whose
    ///         margin covers its whole entry notional, or above the largest price.
    function liquidationPrice(address account) external view returns (bool ok, uint256 price);

    /// @notice liquidationPrice for a position of `size` (signed, 18 decimals) entered at
    ///         `entry` (USDC per token, 18 decimals) with `margin_` USDC, on this market's
    ///         tier: the price a trade would leave before it is made.
    function liquidationPriceFor(int256 size, uint256 entry, uint256 margin_)
        external
        view
        returns (bool ok, uint256 price);

    /// @notice Equity, as a share of notional, a partial liquidation restores.
    function liquidationTargetBps() external view returns (uint256);

    function positions(address account)
        external
        view
        returns (int256 size, uint256 entryPrice, int256 fundingSnapshot);

    function margin(address account) external view returns (uint256);

    function withdrawable(address account) external view returns (uint256);

    function pendingFunding(address account) external view returns (int256);

    /// @notice Margin as settling funding now would leave it, plus unrealized PnL at the mark.
    function equity(address account) external view returns (int256);

    /// @notice Position notional at the mark times the tier's maintenance rate, rounded up.
    function maintenanceMargin(address account) external view returns (uint256);

    function skewCap() external view returns (uint256);

    /// @notice Open interest each side may reach through opens and size increases: the lower
    ///         of the cap set at launch and the live cap from the price source's depth (zero
    ///         while that cannot be read). Reducing and closing are never limited by it.
    function openInterestCap() external view returns (uint256);
}
