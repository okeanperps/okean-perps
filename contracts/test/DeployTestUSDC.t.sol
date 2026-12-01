// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {DeployTestUSDC} from "../script/DeployTestUSDC.s.sol";
import {TestUSDC} from "../src/test-tokens/TestUSDC.sol";

contract DeployTestUSDCTest is Test {
    DeployTestUSDC internal deployer;

    function setUp() public {
        deployer = new DeployTestUSDC();
    }

    function test_DeploysOnElysiumTestnet() public {
        vm.chainId(99_801);
        TestUSDC token = deployer.run();
        assertEq(token.decimals(), 6);
    }

    function test_RefusesElysiumMainnet() public {
        vm.chainId(99_901);
        vm.expectRevert(abi.encodeWithSelector(DeployTestUSDC.WrongChain.selector, 99_901));
        deployer.run();
    }

    function testFuzz_RefusesEveryOtherChain(uint64 chainId) public {
        vm.assume(chainId != 99_801);
        vm.chainId(chainId);
        vm.expectRevert(abi.encodeWithSelector(DeployTestUSDC.WrongChain.selector, chainId));
        deployer.run();
    }
}
