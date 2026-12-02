// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice What a market may do at the current price age.
/// @dev Live: everything. CloseOnly: no new positions or leverage increases.
///      Paused: close-only and liquidations paused, so nobody is liquidated on a dead price.
enum PriceStatus {
    Live,
    CloseOnly,
    Paused
}

/// @title IPriceAdapter
/// @notice Price feed for one market. The source is fixed at creation; every read names the
///         source the caller expects and reverts if it is not the pinned one.
/// @dev Prices are USDC per one whole unit of the market's token, with 18 decimals.
interface IPriceAdapter {
    /// @notice Raised when a read names a source other than the pinned one.
    error SourceMismatch(bytes32 pinned, bytes32 given);

    /// @notice Emitted on every accepted update.
    /// @param rawPrice Price read from the source.
    /// @param acceptedPrice Price stored after the move cap.
    /// @param priceTime Time the reading refers to, in seconds (UTC).
    /// @param clamped True when the move cap changed the price.
    event PriceUpdated(uint256 rawPrice, uint256 acceptedPrice, uint256 priceTime, bool clamped);

    /// @notice The pinned price source.
    function source() external view returns (bytes32);

    /// @notice Largest move one update may make, in basis points of the last accepted price.
    function moveCapBps() external view returns (uint256);

    /// @notice Last accepted price.
    function lastPrice() external view returns (uint256);

    /// @notice Source price read at the last accepted update, before the move cap.
    function lastRawPrice() external view returns (uint256);

    /// @notice Time the last accepted price refers to, in seconds (UTC).
    function lastUpdatedAt() external view returns (uint256);

    /// @notice Status from the age of the last accepted price.
    function status() external view returns (PriceStatus);

    /// @notice Last accepted price and its status. Reverts unless `expectedSource` is pinned.
    function markPrice(bytes32 expectedSource)
        external
        view
        returns (uint256 price, PriceStatus priceStatus);

    /// @notice Whether `tradePrice` is within the entry band of the entry reference price.
    ///         Returns false when the reference cannot be read. Reverts on a foreign source.
    function checkEntry(bytes32 expectedSource, uint256 tradePrice) external view returns (bool);

    /// @notice Whether the last accepted price is within the entry band of the entry reference
    ///         price. While false, the market blocks new positions and size increases, so
    ///         nobody opens against a mark that is still catching up. False when the reference
    ///         cannot be read. Reverts on a foreign source.
    function markWithinEntryBand(bytes32 expectedSource) external view returns (bool);

    /// @notice The current entry reference price: the 5-minute average for pools, a fresh
    ///         accepted oracle price for HyperCore. ok = false when it cannot be read.
    ///         Reverts on a foreign source.
    function entryReference(bytes32 expectedSource) external view returns (bool ok, uint256 price);

    /// @notice Largest open interest per side, in USDC notional, that the source's depth
    ///         supports now. Pool adapters: a share of the USDC it costs to move the pool's
    ///         price 2%, from the last 30 minutes' mean tick and harmonic-mean liquidity.
    ///         ok = false when it cannot be read. Reverts on a foreign source.
    function openInterestCap(bytes32 expectedSource) external view returns (bool ok, uint256 cap);

    /// @notice Reads the source and stores a capped price. Anyone may call it. Returns false,
    ///         without reverting, when the update is too early or the reading is unusable.
    function update() external returns (bool accepted);
}
