// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockHyperCorePrices} from "../../src/mocks/MockHyperCorePrices.sol";

contract MockHyperCorePricesTest is Test {
    MockHyperCorePrices internal prices;
    address internal stranger = makeAddr("stranger");

    event PricesSet(
        uint32 indexed feedId, uint256 oraclePrice, uint256 markPrice, uint256 timestamp
    );

    function setUp() public {
        vm.warp(1_800_000_000);
        prices = new MockHyperCorePrices();
    }

    function test_DeploysOnLocalTestChain() public {
        vm.chainId(31_337);
        new MockHyperCorePrices();
    }

    function test_DeploysOnElysiumTestnet() public {
        vm.chainId(99_801);
        new MockHyperCorePrices();
    }

    function test_RefusesElysiumMainnet() public {
        vm.chainId(99_901);
        vm.expectRevert(abi.encodeWithSelector(MockHyperCorePrices.WrongChain.selector, 99_901));
        new MockHyperCorePrices();
    }

    function testFuzz_RefusesEveryOtherChain(uint64 chainId) public {
        vm.assume(chainId != 99_801 && chainId != 31_337);
        vm.chainId(chainId);
        vm.expectRevert(abi.encodeWithSelector(MockHyperCorePrices.WrongChain.selector, chainId));
        new MockHyperCorePrices();
    }

    function test_OperatorIsDeployer() public view {
        assertEq(prices.OPERATOR(), address(this));
    }

    function test_SetAndRead() public {
        vm.expectEmit(true, false, false, true, address(prices));
        emit PricesSet(3, 2e18, 2.01e18, vm.getBlockTimestamp());
        prices.setPrices(3, 2e18, 2.01e18, vm.getBlockTimestamp());

        (uint256 oracle, uint256 mark, uint256 timestamp) = prices.read(3);
        assertEq(oracle, 2e18);
        assertEq(mark, 2.01e18);
        assertEq(timestamp, vm.getBlockTimestamp());
    }

    function test_OnlyOperatorSetsPrices() public {
        vm.expectRevert(abi.encodeWithSelector(MockHyperCorePrices.NotOperator.selector, stranger));
        vm.prank(stranger);
        prices.setPrices(3, 1e18, 1e18, vm.getBlockTimestamp());
    }

    function test_ReadOfUnsetFeedReverts() public {
        vm.expectRevert(abi.encodeWithSelector(MockHyperCorePrices.FeedNotSet.selector, 4));
        prices.read(4);
    }

    function test_SetRejectsZeroTimestamp() public {
        vm.expectRevert(MockHyperCorePrices.ZeroTimestamp.selector);
        prices.setPrices(3, 1e18, 1e18, 0);
    }
}
