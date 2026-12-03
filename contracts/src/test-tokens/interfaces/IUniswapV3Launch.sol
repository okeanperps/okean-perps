// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IUniswapV3PoolCreator
/// @notice The Elysium testnet Uniswap v3 factory calls the test-token launcher makes.
interface IUniswapV3PoolCreator {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address pool);
}

/// @title IUniswapV3PoolMint
/// @notice The Uniswap v3 pool calls the test-token launcher makes to open a pool and add its
///         one locked position.
interface IUniswapV3PoolMint {
    function token0() external view returns (address);

    function initialize(uint160 sqrtPriceX96) external;

    function mint(
        address recipient,
        int24 tickLower,
        int24 tickUpper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256 amount0, uint256 amount1);
}
