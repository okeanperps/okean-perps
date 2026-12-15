// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IMarketFactory} from "../src/factory/IMarketFactory.sol";
import {RuneLauncher} from "../src/runes/RuneLauncher.sol";
import {Deployments} from "./Deployments.sol";

/// @notice Deploys the rune launcher beside an existing testnet deployment, bound to its market
///         factory, and adds it to the chain's file as contracts.RuneLauncher:
///         deployments/99801.json on Elysium testnet, deployments/46630.json on Robinhood Chain
///         testnet. Refuses every other chain, and a chain whose file already lists one.
/// @dev Reads DEPLOYER_PRIVATE_KEY and the chain's file.
///      forge script script/DeployRuneLauncher.s.sol --rpc-url elysium_testnet --broadcast
///      --sender <deployer address>
///      (or --rpc-url robinhood_testnet)
contract DeployRuneLauncher is Script {
    error AlreadyDeployed(address runeLauncher);
    error NoMarketFactory(address marketFactory);
    error SenderNotDeployer(address deployer, address sender);
    error WrongBinding(address marketFactory);

    function run() external returns (Deployments.Addresses memory a) {
        uint256 key = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(key);
        if (msg.sender != deployer) revert SenderNotDeployer(deployer, msg.sender);
        a = deploy(key, Deployments.read());
        Deployments.write(a);
    }

    /// @notice Deploys the launcher for the deployment in `a` and returns `a` with it filled in.
    function deploy(uint256 key, Deployments.Addresses memory a)
        public
        returns (Deployments.Addresses memory)
    {
        // Deployments.file refuses every chain but the two testnets.
        Deployments.file(block.chainid);
        if (a.runeLauncher != address(0)) revert AlreadyDeployed(a.runeLauncher);
        if (a.marketFactory.code.length == 0) revert NoMarketFactory(a.marketFactory);

        vm.startBroadcast(key);
        RuneLauncher launcher = new RuneLauncher(IMarketFactory(a.marketFactory));
        vm.stopBroadcast();

        if (
            address(launcher.marketFactory()) != a.marketFactory
                || address(launcher.usdc()) != a.testUsdc
                || launcher.dexFactory() != a.uniswapV3Factory
        ) {
            revert WrongBinding(address(launcher.marketFactory()));
        }
        a.runeLauncher = address(launcher);
        return a;
    }
}
