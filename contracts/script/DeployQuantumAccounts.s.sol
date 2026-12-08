// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IMarketFactory} from "../src/factory/IMarketFactory.sol";
import {QuantumAccountFactory} from "../src/quantum/QuantumAccountFactory.sol";
import {Deployments} from "./Deployments.sol";

/// @notice Deploys the quantum account factory beside an existing testnet deployment, bound to
///         its market factory, and adds it to the chain's file as
///         contracts.QuantumAccountFactory: deployments/99801.json on Elysium testnet,
///         deployments/46630.json on Robinhood Chain testnet. Refuses every other chain, and a
///         chain whose file already lists one.
/// @dev Reads DEPLOYER_PRIVATE_KEY and the chain's file.
///      forge script script/DeployQuantumAccounts.s.sol --rpc-url elysium_testnet --broadcast
///      --sender <deployer address>
///      (or --rpc-url robinhood_testnet)
contract DeployQuantumAccounts is Script {
    error AlreadyDeployed(address quantumAccountFactory);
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

    /// @notice Deploys the factory for the deployment in `a` and returns `a` with it filled in.
    function deploy(uint256 key, Deployments.Addresses memory a)
        public
        returns (Deployments.Addresses memory)
    {
        // Deployments.file refuses every chain but the two testnets.
        Deployments.file(block.chainid);
        if (a.quantumAccountFactory != address(0)) revert AlreadyDeployed(a.quantumAccountFactory);
        if (a.marketFactory.code.length == 0) revert NoMarketFactory(a.marketFactory);

        vm.startBroadcast(key);
        QuantumAccountFactory f = new QuantumAccountFactory(IMarketFactory(a.marketFactory));
        vm.stopBroadcast();

        if (
            address(f.marketFactory()) != a.marketFactory
                || f.implementation().marginToken() != a.testUsdc
        ) {
            revert WrongBinding(address(f.marketFactory()));
        }
        a.quantumAccountFactory = address(f);
        return a;
    }
}
