// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IHyperCorePriceSource
/// @notice HyperCore prices for one asset, as the HyperCore adapter consumes them. Elysium's
///         HyperCore market-data precompile is reached through a wrapper with this shape.
interface IHyperCorePriceSource {
    /// @param feedId HyperCore asset index.
    /// @return oraclePrice HyperCore oracle price, USDC per whole unit, 18 decimals.
    /// @return markPrice HyperCore mark price, same units.
    /// @return timestamp HyperCore time of the reading, in seconds (UTC).
    function read(uint32 feedId)
        external
        view
        returns (uint256 oraclePrice, uint256 markPrice, uint256 timestamp);
}
