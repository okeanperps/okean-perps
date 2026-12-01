// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title PricingConstants
/// @notice Fixed pricing limits shared by every price adapter. None of these can be set by a
///         market creator: a market's own move cap comes from its tier and must sit inside
///         [MIN_MOVE_CAP_BPS, MAX_MOVE_CAP_BPS].
library PricingConstants {
    /// @notice Basis-point denominator.
    uint256 internal constant BPS = 10_000;

    /// @notice Smallest allowed per-update move cap: 0.5%. The circuit breaker can never be off.
    uint256 internal constant MIN_MOVE_CAP_BPS = 50;

    /// @notice Largest allowed per-update move cap: 10%.
    uint256 internal constant MAX_MOVE_CAP_BPS = 1000;

    /// @notice Trade prices must sit within 2% of the entry reference price.
    uint256 internal constant ENTRY_BAND_BPS = 200;

    /// @notice Pool-priced markets: mark price is the 30-minute time-weighted average.
    uint32 internal constant MARK_WINDOW = 30 minutes;

    /// @notice Pool-priced markets: trade entry is checked against the 5-minute average.
    uint32 internal constant ENTRY_WINDOW = 5 minutes;

    /// @notice Pool-priced markets: at most one accepted update per 30 seconds.
    uint256 internal constant POOL_MIN_UPDATE_INTERVAL = 30 seconds;

    /// @notice Pool-priced markets: close-only once the last accepted update is 10 minutes old.
    uint256 internal constant POOL_STALE_AFTER = 10 minutes;

    /// @notice Pool-priced markets: liquidations pause once the last update is 60 minutes old.
    uint256 internal constant POOL_PAUSE_AFTER = 60 minutes;

    /// @notice HyperCore: a reading older than 2 seconds by its HyperCore timestamp is rejected.
    uint256 internal constant HYPERCORE_MAX_READING_AGE = 2 seconds;

    /// @notice HyperCore: oracle and mark price must agree within 1%.
    uint256 internal constant HYPERCORE_AGREEMENT_BPS = 100;

    /// @notice HyperCore: at most one accepted update per second.
    uint256 internal constant HYPERCORE_MIN_UPDATE_INTERVAL = 1 seconds;

    /// @notice HyperCore: liquidations pause once the last accepted reading is 60 minutes old.
    uint256 internal constant HYPERCORE_PAUSE_AFTER = 60 minutes;
}
