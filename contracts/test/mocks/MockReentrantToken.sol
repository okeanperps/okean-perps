// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Token whose decimals() calls back into a target once armed, and reverts with
///         whatever that call reverted with, so a test sees why the callback failed.
contract MockReentrantToken is ERC20 {
    address public target;
    bytes public payload;

    constructor() ERC20("Reentrant", "RE") {}

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function decimals() public view override returns (uint8) {
        if (target != address(0)) {
            (bool ok, bytes memory ret) = target.staticcall(payload);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(ret, 32), mload(ret))
                }
            }
        }
        return 18;
    }
}
