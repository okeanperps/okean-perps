// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {RobinhoodChains} from "../src/config/RobinhoodChains.sol";

/// @notice The system contract every Robinhood Chain node serves at a fixed address.
interface IRobinhoodSystem {
    /// @notice The chain's own current block number.
    function arbBlockNumber() external view returns (uint256);
}

/// @title ChainBlock
/// @notice The current chain's own block number, the one indexers count in. On Robinhood Chain
///         `block.number` is the parent chain's block number, so it is read from the chain's
///         system contract instead.
library ChainBlock {
    address internal constant ROBINHOOD_SYSTEM = address(100);

    function number() internal view returns (uint256) {
        if (
            block.chainid == RobinhoodChains.TESTNET_CHAIN_ID
                || block.chainid == RobinhoodChains.MAINNET_CHAIN_ID
        ) {
            return IRobinhoodSystem(ROBINHOOD_SYSTEM).arbBlockNumber();
        }
        return block.number;
    }
}
