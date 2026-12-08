// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {DeployQuantumAccounts} from "../../script/DeployQuantumAccounts.s.sol";
import {Deployments} from "../../script/Deployments.sol";
import {QuantumAccountFactory} from "../../src/quantum/QuantumAccountFactory.sol";
import {DeployTestBase, JsonWriter} from "./DeployTestnet.t.sol";

contract DeployQuantumAccountsTest is DeployTestBase {
    DeployQuantumAccounts internal quantum;
    Deployments.Addresses internal base;

    function setUp() public override {
        super.setUp();
        base = script.deploy(_config());
        quantum = new DeployQuantumAccounts();
    }

    /// The factory deploys from the deployer, bound to the deployment's market factory, and
    /// the file gains contracts.QuantumAccountFactory with everything else as it was.
    function test_DeploysAndAddsToTheFile() public {
        uint64 nonce = vm.getNonce(deployer);
        Deployments.Addresses memory a = quantum.deploy(deployerKey, base);
        assertEq(a.quantumAccountFactory, vm.computeCreateAddress(deployer, nonce));
        QuantumAccountFactory f = QuantumAccountFactory(a.quantumAccountFactory);
        assertEq(address(f.marketFactory()), base.marketFactory);
        assertEq(f.implementation().marginToken(), base.testUsdc);

        JsonWriter w = new JsonWriter();
        string memory json = w.write(a);
        assertEq(vm.parseJsonAddress(json, ".contracts.QuantumAccountFactory"), address(f));
        assertEq(vm.parseJsonKeys(json, ".contracts").length, 5);
        Deployments.Addresses memory back = w.read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));

        Deployments.Addresses memory without = back;
        without.quantumAccountFactory = address(0);
        assertEq(keccak256(abi.encode(without)), keccak256(abi.encode(base)));
    }

    function test_RefusesASecondFactory() public {
        Deployments.Addresses memory a = quantum.deploy(deployerKey, base);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployQuantumAccounts.AlreadyDeployed.selector, a.quantumAccountFactory
            )
        );
        quantum.deploy(deployerKey, a);
    }

    function test_RefusesAMissingMarketFactory() public {
        Deployments.Addresses memory a = base;
        a.marketFactory = address(0xdead);
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuantumAccounts.NoMarketFactory.selector, address(0xdead))
        );
        quantum.deploy(deployerKey, a);
    }

    function test_RefusesMainnets() public {
        uint256[2] memory mainnets = [uint256(99_901), 4663];
        for (uint256 i; i < 2; ++i) {
            vm.chainId(mainnets[i]);
            vm.expectRevert(abi.encodeWithSelector(Deployments.NotATestnet.selector, mainnets[i]));
            quantum.deploy(deployerKey, base);
        }
    }

    function test_RunRefusesOtherSender() public {
        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(deployerKey)));
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployQuantumAccounts.SenderNotDeployer.selector, deployer, address(this)
            )
        );
        quantum.run();
    }
}

/// The same, on Robinhood Chain testnet.
contract DeployQuantumAccountsRobinhoodTest is DeployQuantumAccountsTest {
    function _chainId() internal pure override returns (uint256) {
        return 46_630;
    }
}
