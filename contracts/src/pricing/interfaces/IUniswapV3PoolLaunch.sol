// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IUniswapV3PoolOracle} from "./IUniswapV3PoolOracle.sol";

/// @title IUniswapV3PoolLaunch
/// @notice What the market factory reads from an Elysium Uniswap v3 pool at launch: the
///         oracle view, the factory and fee that identify the pool, and the call that extends
///         its TWAP history. Still no spot values.
interface IUniswapV3PoolLaunch is IUniswapV3PoolOracle {
    function factory() external view returns (address);

    function fee() external view returns (uint24);

    function increaseObservationCardinalityNext(uint16 observationCardinalityNext) external;
}
