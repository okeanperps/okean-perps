// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

/// @title IRuneDexFactory
/// @notice The Uniswap v3 factory calls the rune launcher makes.
interface IRuneDexFactory {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);

    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address pool);
}

/// @title IRunePool
/// @notice The Uniswap v3 pool calls the rune launcher makes: open the pool at the mint price,
///         bring it back there at the seal if it was moved, and add the one locked position.
interface IRunePool {
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        );

    function initialize(uint160 sqrtPriceX96) external;

    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        bytes calldata data
    ) external returns (int256 amount0, int256 amount1);

    function mint(
        address recipient,
        int24 tickLower,
        int24 tickUpper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256 amount0, uint256 amount1);
}
