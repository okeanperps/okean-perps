// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice Test stand-in for the DEX factory that created a pool: answers getPool for both
///         token orders, as the real one does.
contract MockDexFactory {
    mapping(address => mapping(address => mapping(uint24 => address))) public getPool;

    function setPool(address tokenA, address tokenB, uint24 fee, address pool) external {
        getPool[tokenA][tokenB][fee] = pool;
        getPool[tokenB][tokenA][fee] = pool;
    }
}
