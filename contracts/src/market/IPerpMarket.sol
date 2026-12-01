// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {PriceStatus} from "../pricing/IPriceAdapter.sol";

/// @title IPerpMarket
/// @notice One perpetual market: USDC margin, one net position per account, priced by one
///         pinned price adapter. Every trader trades against the market; its backing balance
///         is the counterparty for profit, loss, funding and fees.
/// @dev Sizes are whole tokens with 18 decimals (positive long, negative short), prices are
///      USDC per token with 18 decimals, amounts are native USDC units.
interface IPerpMarket {
    struct TradeResult {
        /// Price the trade filled at: the worse for the trader of mark and entry reference.
        uint256 fillPrice;
        /// PnL realized on the reduced part, after any clamp, before any payout cap.
        int256 realizedPnl;
        /// Trading fee charged.
        uint256 tradingFee;
        /// Skew fee charged.
        uint256 skewFee;
    }

    error ZeroAddress();
    error UnsupportedCollateral();
    error InvalidMaxOpenInterest(uint256 maxOpenInterest);
    error ZeroAmount();
    error ZeroSize();
    error NoPosition();
    error SelfTrade(address account);
    error PriceNotLive(PriceStatus status);
    error MarkOutsideEntryBand();
    error ReferenceUnavailable();
    error SlippageExceeded(uint256 fillPrice, uint256 limitPrice);
    error OpenInterestCapExceeded(uint256 notional, uint256 maxOpenInterest);
    error SkewCapExceeded(uint256 skewNotional, uint256 skewCap);
    error InsufficientMargin(uint256 required, uint256 available);
    error PositionBelowMinimum(uint256 notional);
    error WithdrawTooLarge(uint256 requested, uint256 available);

    event MarginDeposited(address indexed account, uint256 amount);
    event MarginWithdrawn(address indexed account, uint256 amount);
    event BackingAdded(address indexed account, uint256 amount);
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
    event ProfitCapped(address indexed account, uint256 owed, uint256 paid);
    event BadDebt(address indexed account, uint256 amount);

    /// @notice Adds USDC margin to the caller's account.
    function depositMargin(uint256 amount) external;

    /// @notice Withdraws free margin: what keeps equity, with unrealized profit ignored and
    ///         unrealized loss counted at the worse price, at or above initial margin.
    function withdrawMargin(uint256 amount) external;

    /// @notice Adds USDC to the market's backing. Accounts that back a market cannot trade it.
    function addBacking(uint256 amount) external;

    /// @notice Opens, increases, reduces or flips the caller's position by `sizeDelta`.
    /// @param limitPrice Highest fill accepted for a buy, lowest for a sell.
    function trade(int256 sizeDelta, uint256 limitPrice) external returns (TradeResult memory);

    /// @notice Closes the caller's whole position. Allowed in every price state.
    function close(uint256 limitPrice) external returns (TradeResult memory);

    /// @notice Brings `account`'s funding up to date. Anyone may call it.
    function settleFunding(address account) external;

    function positions(address account)
        external
        view
        returns (int256 size, uint256 entryPrice, int256 fundingSnapshot);

    function margin(address account) external view returns (uint256);

    function withdrawable(address account) external view returns (uint256);

    function pendingFunding(address account) external view returns (int256);

    function equity(address account) external view returns (int256);

    function maintenanceMargin(address account) external view returns (uint256);

    function skewCap() external view returns (uint256);
}
