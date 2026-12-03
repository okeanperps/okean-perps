// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketTiers} from "../market/MarketTiers.sol";

/// @title IMarketFactory
/// @notice Lets anyone launch a market for a token with a Uniswap v3 USDC pool on Elysium, on
///         a preset tier. A pool is registered first; once the factory has watched it for the
///         tier's age, a market can launch on it if the pool is genuine, has 30 minutes of TWAP
///         history and is deep enough, and the creator stakes the tier's minimum in the same
///         transaction. Each pool has one market, whatever the tier; it can be replaced only
///         once it is inactive: its creator stake below its tier's minimum and no open
///         interest. The replaced market stays listed and readable.
interface IMarketFactory {
    struct Registration {
        /// When the factory started watching the pool (UTC seconds); zero if never.
        uint64 registeredAt;
        /// The pool's cumulative tick at registration.
        int56 tickCumulative;
        /// The pool's cumulative seconds per liquidity at registration.
        uint160 secondsPerLiquidityX128;
        /// The token the pool pairs with USDC.
        address token;
        /// True when USDC is the pool's token1.
        bool usdcIsToken1;
    }

    struct MarketInfo {
        address pool;
        address token;
        address adapter;
        MarketTiers.Tier tier;
        address creator;
        uint256 maxOpenInterest;
        uint64 createdAt;
    }

    error ZeroAddress();
    error DeployerNotBound(address deployer);
    error NotGenuinePool(address pool);
    error NotUsdcPool(address pool);
    error UnsupportedDecimals(uint8 decimals);
    error TickSpacingTooNarrow(int24 spacing);
    error AlreadyRegistered(address pool);
    error PoolNotRegistered(address pool);
    error PoolTooYoung(uint256 readyAt);
    error InsufficientHistory(address pool);
    error InsufficientDepth(uint256 cost, uint256 minimum);
    error MarketExists(address pool, address market);
    error StakeBelowMinimum(uint256 stake, uint256 minimum);

    event PoolRegistered(address indexed pool, address indexed token, uint256 registeredAt);
    event MarketReplaced(
        address indexed pool, address indexed oldMarket, address indexed newMarket
    );
    event MarketCreated(
        address indexed market,
        address indexed pool,
        address indexed creator,
        address adapter,
        address token,
        MarketTiers.Tier tier,
        uint256 maxOpenInterest,
        uint256 stake
    );

    /// @notice Starts watching `pool`. Anyone may call it, once per pool. Checks the pool is
    ///         genuine, pairs a token of at most 18 decimals with USDC and has a tick spacing
    ///         of at least 10, then records the pool's cumulative readings. A non-zero `cardinalityNext` asks the pool to keep
    ///         that many observations, at the caller's cost, so its TWAP history grows.
    function registerPool(address pool, uint16 cardinalityNext) external;

    /// @notice Launches the market for `pool` on `tier`, with the caller as creator. Deploys the
    ///         price adapter with the pool pinned and the market, records both, and credits
    ///         `stake` USDC (with an allowance to this factory) as the creator stake; `stake`
    ///         must reach the tier's minimum. If the pool already has a market, it must be
    ///         inactive (stake below its tier's minimum, no open interest); it is then replaced.
    function createMarket(address pool, MarketTiers.Tier tier, uint256 stake)
        external
        returns (address market, address adapter);

    /// @notice What a launch on `tier` would get now: the USDC it costs to move the pool's
    ///         price 2% (up or down, whichever costs less), and the open-interest cap.
    ///         Reverts as createMarket would on age, history or registration, but not on
    ///         depth.
    function preview(address pool, MarketTiers.Tier tier)
        external
        view
        returns (uint256 moveCost, uint256 maxOpenInterest);

    /// @notice The preset parameters of `tier`, as every market on it uses them.
    function tierParams(MarketTiers.Tier tier) external pure returns (MarketTiers.Params memory);

    function registration(address pool) external view returns (Registration memory);

    /// @notice The current market of `pool`, or zero.
    function marketOf(address pool) external view returns (address);

    /// @notice Whether `market` could be replaced now: creator stake below its tier's minimum
    ///         and no open interest.
    function isInactive(address market) external view returns (bool);

    function marketCount() external view returns (uint256);

    function marketAt(uint256 index) external view returns (address);

    function info(address market) external view returns (MarketInfo memory);

    /// @notice The USDC every market of this factory settles in.
    function usdc() external view returns (IERC20);

    function treasury() external view returns (address);

    function dexFactory() external view returns (address);
}
