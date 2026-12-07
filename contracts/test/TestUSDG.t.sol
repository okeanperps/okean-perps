// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../src/test-tokens/TestUSDC.sol";
import {TestUSDG} from "../src/test-tokens/TestUSDG.sol";

/// TestUSDG is TestUSDC under USDG's name: six decimals, the same seed, faucet and cooldown.
contract TestUSDGTest is Test {
    TestUSDG internal usdg;
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_800_000_000);
        usdg = new TestUSDG();
    }

    function test_NameSymbolDecimals() public view {
        assertEq(usdg.name(), "Test Global Dollar");
        assertEq(usdg.symbol(), "tUSDG");
        assertEq(usdg.decimals(), 6);
    }

    function test_SeedsTheDeployerOnce() public view {
        assertEq(usdg.balanceOf(address(this)), 69_000e6);
        assertEq(usdg.totalSupply(), usdg.DEPLOYER_SEED());
    }

    function test_FaucetAndCooldown() public {
        vm.prank(alice);
        usdg.claim();
        assertEq(usdg.balanceOf(alice), 25_000e6);

        uint256 availableAt = block.timestamp + 1 days;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestUSDC.FaucetCooldown.selector, availableAt));
        usdg.claim();

        vm.warp(availableAt);
        vm.prank(alice);
        usdg.claim();
        assertEq(usdg.balanceOf(alice), 50_000e6);
    }
}
