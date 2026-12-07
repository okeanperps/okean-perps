// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ChainBlock, IRobinhoodSystem} from "../../script/ChainBlock.sol";

/// Deploy blocks are the chain's own block numbers: on Robinhood Chain they come from the
/// chain's system contract, since block.number there is the parent chain's; on Elysium they are
/// block.number.
contract ChainBlockTest is Test {
    uint256 internal constant PARENT_BLOCK = 24_000_000;
    uint256 internal constant OWN_BLOCK = 130_727_653;

    function setUp() public {
        vm.roll(PARENT_BLOCK);
    }

    function _mockSystem(uint256 number) internal {
        vm.mockCall(
            address(100), abi.encodeCall(IRobinhoodSystem.arbBlockNumber, ()), abi.encode(number)
        );
    }

    function test_RobinhoodMainnetUsesItsOwnBlock() public {
        vm.chainId(4663);
        _mockSystem(OWN_BLOCK);
        assertEq(ChainBlock.number(), OWN_BLOCK);
    }

    function test_RobinhoodTestnetUsesItsOwnBlock() public {
        vm.chainId(46_630);
        _mockSystem(OWN_BLOCK);
        assertEq(ChainBlock.number(), OWN_BLOCK);
    }

    /// On Elysium the system contract is never called, so a call to it would fail the test.
    function test_ElysiumUsesBlockNumber() public {
        vm.mockCallRevert(
            address(100), abi.encodeCall(IRobinhoodSystem.arbBlockNumber, ()), "not on Elysium"
        );
        vm.chainId(99_901);
        assertEq(ChainBlock.number(), PARENT_BLOCK);
        vm.chainId(99_801);
        assertEq(ChainBlock.number(), PARENT_BLOCK);
    }
}
