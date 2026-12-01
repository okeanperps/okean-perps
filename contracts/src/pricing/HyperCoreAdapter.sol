// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CappedPriceAdapter} from "./CappedPriceAdapter.sol";
import {PricingConstants} from "./PricingConstants.sol";
import {IHyperCorePriceSource} from "./interfaces/IHyperCorePriceSource.sol";

/// @title HyperCoreAdapter
/// @notice Prices one asset from HyperCore through a pinned source and feed ID. A reading is
///         used only if it is at most 2 seconds old by its HyperCore timestamp, not from the
///         future, and its oracle and mark prices agree within 1%. The oracle price is stored,
///         capped per update.
/// @dev The source is pinned as (source address << 32) | feedId.
contract HyperCoreAdapter is CappedPriceAdapter {
    uint256 public constant MAX_READING_AGE = PricingConstants.HYPERCORE_MAX_READING_AGE;
    uint256 public constant AGREEMENT_BPS = PricingConstants.HYPERCORE_AGREEMENT_BPS;

    IHyperCorePriceSource internal immutable PRICE_SOURCE;
    uint32 internal immutable FEED_ID;

    error ZeroAddress();
    error ReadingRejected();

    /// @param priceSource_ The HyperCore price source to pin.
    /// @param feedId_ HyperCore asset index to pin.
    /// @param moveCapBps_ Per-update move cap from the market's tier.
    constructor(IHyperCorePriceSource priceSource_, uint32 feedId_, uint256 moveCapBps_)
        CappedPriceAdapter(
            bytes32((uint256(uint160(address(priceSource_))) << 32) | feedId_),
            moveCapBps_,
            PricingConstants.HYPERCORE_MIN_UPDATE_INTERVAL,
            PricingConstants.HYPERCORE_MAX_READING_AGE,
            PricingConstants.HYPERCORE_PAUSE_AFTER
        )
    {
        if (address(priceSource_) == address(0)) revert ZeroAddress();
        PRICE_SOURCE = priceSource_;
        FEED_ID = feedId_;

        (bool ok, uint256 price, uint256 priceTime) = _readFrom(priceSource_, feedId_);
        if (!ok) revert ReadingRejected();
        _seed(price, priceTime);
    }

    /// @notice The pinned HyperCore price source.
    function priceSource() external view returns (address) {
        return address(PRICE_SOURCE);
    }

    /// @notice The pinned HyperCore asset index.
    function feedId() external view returns (uint32) {
        return FEED_ID;
    }

    /// @dev The entry reference is a fresh HyperCore oracle price that passes every check.
    function _entryReference() internal view override returns (bool ok, uint256 price) {
        (ok, price,) = _readFrom(PRICE_SOURCE, FEED_ID);
    }

    function _read() internal view override returns (bool ok, uint256 price, uint256 priceTime) {
        return _readFrom(PRICE_SOURCE, FEED_ID);
    }

    function _readFrom(IHyperCorePriceSource priceSource_, uint32 feedId_)
        internal
        view
        returns (bool ok, uint256 price, uint256 priceTime)
    {
        try priceSource_.read(feedId_) returns (uint256 oracle, uint256 mark, uint256 timestamp) {
            if (oracle == 0 || mark == 0) return (false, 0, 0);
            // The 2-second limit is the HyperCore feed's own freshness rule.
            // forge-lint: disable-start(block-timestamp)
            // slither-disable-next-line timestamp
            if (timestamp > block.timestamp || block.timestamp - timestamp > MAX_READING_AGE) {
                return (false, 0, 0);
            }
            // forge-lint: disable-end(block-timestamp)
            uint256 diff = oracle > mark ? oracle - mark : mark - oracle;
            if (diff > Math.mulDiv(oracle, AGREEMENT_BPS, BPS)) {
                return (false, 0, 0);
            }
            return (true, oracle, timestamp);
        } catch {
            return (false, 0, 0);
        }
    }
}
