// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPriceAdapter, PriceStatus} from "./IPriceAdapter.sol";
import {PricingConstants} from "./PricingConstants.sol";

/// @title CappedPriceAdapter
/// @notice Shared rules for every price adapter: a pinned source, a per-update move cap that
///         can never be below MIN_MOVE_CAP_BPS, one accepted update per minimum interval, and a
///         status that degrades with the age of the last accepted price.
/// @dev Nothing here can be changed after deployment: there is no owner and no setter.
abstract contract CappedPriceAdapter is IPriceAdapter {
    uint256 public constant BPS = PricingConstants.BPS;
    uint256 public constant MIN_MOVE_CAP_BPS = PricingConstants.MIN_MOVE_CAP_BPS;
    uint256 public constant MAX_MOVE_CAP_BPS = PricingConstants.MAX_MOVE_CAP_BPS;
    uint256 public constant ENTRY_BAND_BPS = PricingConstants.ENTRY_BAND_BPS;

    bytes32 internal immutable SOURCE;
    uint256 internal immutable MOVE_CAP_BPS;
    uint256 internal immutable MIN_UPDATE_INTERVAL;
    uint256 internal immutable STALE_AFTER;
    uint256 internal immutable PAUSE_AFTER;

    /// @inheritdoc IPriceAdapter
    uint256 public lastPrice;
    /// @inheritdoc IPriceAdapter
    uint256 public lastRawPrice;
    /// @inheritdoc IPriceAdapter
    uint256 public lastUpdatedAt;

    error MoveCapOutOfRange(uint256 moveCapBps);
    error ZeroSource();

    constructor(
        bytes32 source_,
        uint256 moveCapBps_,
        uint256 minUpdateInterval_,
        uint256 staleAfter_,
        uint256 pauseAfter_
    ) {
        if (source_ == bytes32(0)) revert ZeroSource();
        if (moveCapBps_ < MIN_MOVE_CAP_BPS || moveCapBps_ > MAX_MOVE_CAP_BPS) {
            revert MoveCapOutOfRange(moveCapBps_);
        }
        SOURCE = source_;
        MOVE_CAP_BPS = moveCapBps_;
        MIN_UPDATE_INTERVAL = minUpdateInterval_;
        STALE_AFTER = staleAfter_;
        PAUSE_AFTER = pauseAfter_;
    }

    /// @inheritdoc IPriceAdapter
    function source() external view returns (bytes32) {
        return SOURCE;
    }

    /// @inheritdoc IPriceAdapter
    function moveCapBps() external view returns (uint256) {
        return MOVE_CAP_BPS;
    }

    /// @notice Minimum time between two accepted updates, in seconds.
    function minUpdateInterval() external view returns (uint256) {
        return MIN_UPDATE_INTERVAL;
    }

    /// @notice Age after which the market is close-only, in seconds.
    function staleAfter() external view returns (uint256) {
        return STALE_AFTER;
    }

    /// @notice Age after which liquidations pause, in seconds.
    function pauseAfter() external view returns (uint256) {
        return PAUSE_AFTER;
    }

    // Age limits are minutes long for pools and come from the reading's own timestamp for
    // HyperCore; a sequencer cannot shift block time far enough to matter.
    // forge-lint: disable-start(block-timestamp)

    /// @inheritdoc IPriceAdapter
    function status() public view returns (PriceStatus) {
        uint256 age = block.timestamp - lastUpdatedAt;
        // slither-disable-next-line timestamp
        if (age > PAUSE_AFTER) return PriceStatus.Paused;
        // slither-disable-next-line timestamp
        if (age > STALE_AFTER) return PriceStatus.CloseOnly;
        return PriceStatus.Live;
    }

    /// @inheritdoc IPriceAdapter
    function markPrice(bytes32 expectedSource)
        external
        view
        returns (uint256 price, PriceStatus priceStatus)
    {
        _checkSource(expectedSource);
        return (lastPrice, status());
    }

    /// @inheritdoc IPriceAdapter
    function checkEntry(bytes32 expectedSource, uint256 tradePrice) external view returns (bool) {
        _checkSource(expectedSource);
        (bool ok, uint256 refPrice) = _entryReference();
        return ok && _withinEntryBand(tradePrice, refPrice);
    }

    /// @inheritdoc IPriceAdapter
    function markWithinEntryBand(bytes32 expectedSource) external view returns (bool) {
        _checkSource(expectedSource);
        (bool ok, uint256 refPrice) = _entryReference();
        return ok && _withinEntryBand(lastPrice, refPrice);
    }

    /// @inheritdoc IPriceAdapter
    function entryReference(bytes32 expectedSource) external view returns (bool ok, uint256 price) {
        _checkSource(expectedSource);
        return _entryReference();
    }

    /// @inheritdoc IPriceAdapter
    function openInterestCap(bytes32 expectedSource) external view returns (bool ok, uint256 cap) {
        _checkSource(expectedSource);
        return _openInterestCap();
    }

    /// @inheritdoc IPriceAdapter
    function update() external returns (bool accepted) {
        _beforeUpdate();
        // slither-disable-next-line timestamp
        if (block.timestamp < lastUpdatedAt + MIN_UPDATE_INTERVAL) return false;
        (bool ok, uint256 raw, uint256 priceTime) = _read();
        // slither-disable-next-line timestamp
        if (!ok || priceTime <= lastUpdatedAt) return false;

        uint256 next = _clamp(lastPrice, raw);
        lastPrice = next;
        lastRawPrice = raw;
        lastUpdatedAt = priceTime;
        emit PriceUpdated(raw, next, priceTime, next != raw);
        return true;
    }

    // forge-lint: disable-end(block-timestamp)

    /// @dev Reads the pinned source. Must not revert; returns ok = false for any unusable
    ///      reading. `priceTime` must not be later than block.timestamp.
    function _read() internal view virtual returns (bool ok, uint256 price, uint256 priceTime);

    /// @dev Current entry reference price. Must not revert; ok = false when unreadable.
    function _entryReference() internal view virtual returns (bool ok, uint256 price);

    /// @dev Runs at the start of every update() call, accepted or not. Must not revert.
    function _beforeUpdate() internal virtual {}

    /// @dev Depth limit of the source. No limit unless an adapter can measure one; must not
    ///      revert.
    function _openInterestCap() internal view virtual returns (bool ok, uint256 cap) {
        return (true, type(uint256).max);
    }

    /// @dev Stores the first price, uncapped. Only called from a constructor.
    function _seed(uint256 price, uint256 priceTime) internal {
        lastPrice = price;
        lastRawPrice = price;
        lastUpdatedAt = priceTime;
        emit PriceUpdated(price, price, priceTime, false);
    }

    function _checkSource(bytes32 expectedSource) internal view {
        if (expectedSource != SOURCE) revert SourceMismatch(SOURCE, expectedSource);
    }

    /// @dev True when `tradePrice` is within ENTRY_BAND_BPS of `refPrice`.
    function _withinEntryBand(uint256 tradePrice, uint256 refPrice) internal pure returns (bool) {
        uint256 diff = tradePrice > refPrice ? tradePrice - refPrice : refPrice - tradePrice;
        return diff <= Math.mulDiv(refPrice, ENTRY_BAND_BPS, BPS);
    }

    /// @dev Moves at most MOVE_CAP_BPS of `prev` towards `raw`, and at least one unit, so a
    ///      price too small for the cap to round above zero can never freeze.
    function _clamp(uint256 prev, uint256 raw) internal view returns (uint256) {
        uint256 maxStep = Math.max(1, Math.mulDiv(prev, MOVE_CAP_BPS, BPS));
        if (raw > prev) return raw - prev > maxStep ? prev + maxStep : raw;
        return prev - raw > maxStep ? prev - maxStep : raw;
    }
}
