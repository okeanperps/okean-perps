// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {TestUSDC} from "../src/test-tokens/TestUSDC.sol";
import {ElysiumChains} from "../src/config/ElysiumChains.sol";

/// @notice Deploys TestUSDC. Refuses to run on any chain except Elysium testnet.
/// @dev forge script script/DeployTestUSDC.s.sol --rpc-url elysium_testnet --broadcast
contract DeployTestUSDC is Script {
    error WrongChain(uint256 chainId);

    function run() external returns (TestUSDC token) {
        if (block.chainid != ElysiumChains.TESTNET_CHAIN_ID) revert WrongChain(block.chainid);
        vm.startBroadcast();
        token = new TestUSDC();
        vm.stopBroadcast();
    }
}
