// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {DeployQuantumAccounts} from "../../script/DeployQuantumAccounts.s.sol";
import {DeployRuneLauncher} from "../../script/DeployRuneLauncher.s.sol";
import {Deployments} from "../../script/Deployments.sol";
import {RuneLauncher} from "../../src/runes/RuneLauncher.sol";
import {DeployTestBase, JsonWriter} from "./DeployTestnet.t.sol";

contract DeployRuneLauncherTest is DeployTestBase {
    DeployRuneLauncher internal runes;
    Deployments.Addresses internal base;

    function setUp() public override {
        super.setUp();
        base = script.deploy(_config());
        runes = new DeployRuneLauncher();
    }

    /// The launcher deploys from the deployer, bound to the deployment's market factory, and
    /// the file gains contracts.RuneLauncher with everything else as it was.
    function test_DeploysAndAddsToTheFile() public {
        uint64 nonce = vm.getNonce(deployer);
        Deployments.Addresses memory a = runes.deploy(deployerKey, base);
        assertEq(a.runeLauncher, vm.computeCreateAddress(deployer, nonce));
        RuneLauncher l = RuneLauncher(a.runeLauncher);
        assertEq(address(l.marketFactory()), base.marketFactory);
        assertEq(address(l.usdc()), base.testUsdc);
        assertEq(l.dexFactory(), base.uniswapV3Factory);

        JsonWriter w = new JsonWriter();
        string memory json = w.write(a);
        assertEq(vm.parseJsonAddress(json, ".contracts.RuneLauncher"), address(l));
        assertEq(vm.parseJsonKeys(json, ".contracts").length, 5);
        Deployments.Addresses memory back = w.read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));

        Deployments.Addresses memory without = back;
        without.runeLauncher = address(0);
        assertEq(keccak256(abi.encode(without)), keccak256(abi.encode(base)));
    }

    /// Beside the quantum account factory, the file lists both.
    function test_SitsBesideTheQuantumFactory() public {
        Deployments.Addresses memory a = new DeployQuantumAccounts().deploy(deployerKey, base);
        a = runes.deploy(deployerKey, a);
        JsonWriter w = new JsonWriter();
        string memory json = w.write(a);
        assertEq(vm.parseJsonKeys(json, ".contracts").length, 6);
        assertEq(keccak256(abi.encode(w.read(json))), keccak256(abi.encode(a)));
    }

    function test_RefusesASecondLauncher() public {
        Deployments.Addresses memory a = runes.deploy(deployerKey, base);
        vm.expectRevert(
            abi.encodeWithSelector(DeployRuneLauncher.AlreadyDeployed.selector, a.runeLauncher)
        );
        runes.deploy(deployerKey, a);
    }

    function test_RefusesAMissingMarketFactory() public {
        Deployments.Addresses memory a = base;
        a.marketFactory = address(0xdead);
        vm.expectRevert(
            abi.encodeWithSelector(DeployRuneLauncher.NoMarketFactory.selector, address(0xdead))
        );
        runes.deploy(deployerKey, a);
    }

    function test_RefusesMainnets() public {
        uint256[2] memory mainnets = [uint256(99_901), 4663];
        for (uint256 i; i < 2; ++i) {
            vm.chainId(mainnets[i]);
            vm.expectRevert(abi.encodeWithSelector(Deployments.NotATestnet.selector, mainnets[i]));
            runes.deploy(deployerKey, base);
        }
    }

    function test_RunRefusesOtherSender() public {
        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(deployerKey)));
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRuneLauncher.SenderNotDeployer.selector, deployer, address(this)
            )
        );
        runes.run();
    }
}

/// The same, on Robinhood Chain testnet.
contract DeployRuneLauncherRobinhoodTest is DeployRuneLauncherTest {
    function _chainId() internal pure override returns (uint256) {
        return 46_630;
    }
}
