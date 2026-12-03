// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IUniswapV3FactoryAdmin
/// @notice The Uniswap v3 factory reads and the one owner call the testnet deploy makes.
interface IUniswapV3FactoryAdmin {
    function owner() external view returns (address);

    function setOwner(address owner) external;

    function feeAmountTickSpacing(uint24 fee) external view returns (int24);

    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}

/// @title ISwapRouterImmutables
/// @notice The SwapRouter's constructor-set addresses.
interface ISwapRouterImmutables {
    function factory() external view returns (address);

    // forge-lint: disable-next-line(mixed-case-function)
    function WETH9() external view returns (address);
}
