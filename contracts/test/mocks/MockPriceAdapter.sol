// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPriceAdapter, PriceStatus} from "../../src/pricing/IPriceAdapter.sol";

/// @notice Price adapter for market tests: mark, status, entry band and entry reference are
///         all set directly. update() never changes anything.
contract MockPriceAdapter is IPriceAdapter {
    bytes32 public immutable source;
    uint256 public lastPrice;
    uint256 public lastRawPrice;
    uint256 public lastUpdatedAt;
    PriceStatus public status;
    uint256 public moveCapBps = 200;

    bool public band = true;
    bool public refOk = true;
    uint256 public refPrice;
    bool public updateReverts;
    bool public openInterestCapOk = true;
    uint256 public liveOpenInterestCap = type(uint256).max;
    uint256 public updateCalls;

    constructor(bytes32 source_, uint256 price) {
        source = source_;
        lastPrice = price;
        lastRawPrice = price;
        refPrice = price;
        lastUpdatedAt = block.timestamp;
    }

    /// @notice Moves mark and reference together, with the band open.
    function setPrice(uint256 price) external {
        lastPrice = price;
        lastRawPrice = price;
        refPrice = price;
        refOk = true;
        band = true;
    }

    function setMark(uint256 price) external {
        lastPrice = price;
        lastRawPrice = price;
    }

    function setStatus(PriceStatus status_) external {
        status = status_;
    }

    function setBand(bool band_) external {
        band = band_;
    }

    function setRef(bool ok, uint256 price) external {
        refOk = ok;
        refPrice = price;
    }

    function setOpenInterestCap(bool ok, uint256 cap) external {
        openInterestCapOk = ok;
        liveOpenInterestCap = cap;
    }

    function setUpdateReverts(bool reverts) external {
        updateReverts = reverts;
    }

    function update() external returns (bool) {
        require(!updateReverts, "update failed");
        ++updateCalls;
        return false;
    }

    function markPrice(bytes32 expectedSource) external view returns (uint256, PriceStatus) {
        _check(expectedSource);
        return (lastPrice, status);
    }

    function checkEntry(bytes32 expectedSource, uint256 tradePrice) external view returns (bool) {
        _check(expectedSource);
        if (!refOk) return false;
        uint256 diff = tradePrice > refPrice ? tradePrice - refPrice : refPrice - tradePrice;
        return diff <= Math.mulDiv(refPrice, 200, 10_000);
    }

    function markWithinEntryBand(bytes32 expectedSource) external view returns (bool) {
        _check(expectedSource);
        return band;
    }

    function entryReference(bytes32 expectedSource) external view returns (bool, uint256) {
        _check(expectedSource);
        return refOk ? (true, refPrice) : (false, 0);
    }

    function openInterestCap(bytes32 expectedSource) external view returns (bool, uint256) {
        _check(expectedSource);
        return openInterestCapOk ? (true, liveOpenInterestCap) : (false, 0);
    }

    function _check(bytes32 expectedSource) internal view {
        if (expectedSource != source) revert SourceMismatch(source, expectedSource);
    }
}
