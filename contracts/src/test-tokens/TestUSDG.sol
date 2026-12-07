// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {TestUSDC} from "./TestUSDC.sol";

/// @title TestUSDG
/// @notice USDG stand-in for Robinhood Chain testnet margin. Six decimals, like USDG. The same
///         token as TestUSDC under USDG's name: the same faucet amount and cooldown, and the
///         same one-time seed to the deployer for the demo markets.
/// @dev Testnet only. There is no owner, and nothing mints but the constructor's seed and the
///      faucet.
contract TestUSDG is TestUSDC {
    /// @notice The token's name.
    function name() public pure override returns (string memory) {
        return "Test Global Dollar";
    }

    /// @notice The token's symbol.
    function symbol() public pure override returns (string memory) {
        return "tUSDG";
    }
}
