// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ElysiumChains} from "../config/ElysiumChains.sol";
import {IHyperCorePriceSource} from "../pricing/interfaces/IHyperCorePriceSource.sol";

/// @title MockHyperCorePrices
/// @notice Stand-in HyperCore price source for Elysium testnet and local tests, until Elysium's
///         HyperCore market-data precompile is live. The deployer posts prices per feed.
/// @dev Refuses to deploy on any chain except Elysium testnet and the local test chain.
contract MockHyperCorePrices is IHyperCorePriceSource {
    /// @notice Chain ID of the local test chain.
    uint256 public constant LOCAL_TEST_CHAIN_ID = 31_337;

    struct Reading {
        uint256 oraclePrice;
        uint256 markPrice;
        uint256 timestamp;
    }

    /// @notice The only account that may post prices.
    address public immutable OPERATOR;

    mapping(uint32 feedId => Reading reading) internal readings;

    error WrongChain(uint256 chainId);
    error NotOperator(address caller);
    error FeedNotSet(uint32 feedId);
    error ZeroTimestamp();

    event PricesSet(
        uint32 indexed feedId, uint256 oraclePrice, uint256 markPrice, uint256 timestamp
    );

    constructor() {
        if (block.chainid != ElysiumChains.TESTNET_CHAIN_ID && block.chainid != LOCAL_TEST_CHAIN_ID)
        {
            revert WrongChain(block.chainid);
        }
        OPERATOR = msg.sender;
    }

    /// @notice Posts a reading for `feedId`. Prices are USDC per whole unit, 18 decimals.
    function setPrices(uint32 feedId, uint256 oraclePrice, uint256 markPrice, uint256 timestamp)
        external
    {
        if (msg.sender != OPERATOR) revert NotOperator(msg.sender);
        if (timestamp == 0) revert ZeroTimestamp();
        readings[feedId] = Reading(oraclePrice, markPrice, timestamp);
        emit PricesSet(feedId, oraclePrice, markPrice, timestamp);
    }

    /// @inheritdoc IHyperCorePriceSource
    function read(uint32 feedId)
        external
        view
        returns (uint256 oraclePrice, uint256 markPrice, uint256 timestamp)
    {
        Reading memory r = readings[feedId];
        if (r.timestamp == 0) revert FeedNotSet(feedId);
        return (r.oraclePrice, r.markPrice, r.timestamp);
    }
}
