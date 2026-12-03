// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {TickMath} from "../pricing/TickMath.sol";
import {TestToken} from "./TestToken.sol";
import {IUniswapV3PoolCreator, IUniswapV3PoolMint} from "./interfaces/IUniswapV3Launch.sol";

/// @title TestTokenLauncher
/// @notice Testnet only. In one transaction: deploys a fresh test token, creates its tUSDC pool
///         on the Uniswap v3 factory the market factory accepts, opens it at a fixed price, adds
///         one position on both sides of that price paid with the caller's tUSDC and the new
///         token, sends the caller the rest of the supply, and registers the pool with the
///         market factory so its watch period starts. A market can then launch on the pool
///         like on any other, through the market factory's own checks.
/// @dev The position belongs to this contract, which has no way to remove or collect it: the
///      launched liquidity is locked for good. There is no owner and no call into the market
///      factory but registerPool.
contract TestTokenLauncher {
    using SafeERC20 for IERC20;

    struct Launch {
        address token;
        address pool;
        address creator;
    }

    /// @notice 0.3% fee tier, tick spacing 60, enabled on every Uniswap v3 factory.
    uint24 public constant POOL_FEE = 3000;

    /// @notice Start tick with tUSDC as token1: about 1.0024 tUSDC per token (18 against 6
    ///         decimals). Negated when tUSDC is token0, for the same price. On the spacing grid.
    int24 public constant INITIAL_TICK = -276_300;

    /// @notice The position spans this many ticks each side of the start (about 3.7%). The
    ///         market factory reads depth 198 ticks (2%) each side of the time-weighted price,
    ///         so the price can drift 162 ticks (about 1.6%) before a position edge enters that
    ///         band and the side beyond it reads as empty.
    int24 public constant RANGE_TICKS = 360;

    /// @notice Most tUSDC a launch takes from the caller. At this range, moving the price 2%
    ///         costs about 0.56 of it, about 11,700 tUSDC: above the Guarded tier's 10,000
    ///         minimum, below the Standard tier's 50,000.
    uint256 public constant LAUNCH_USDC = 21_000e6;

    /// @notice Each test token's whole supply. About 21,000 go into the pool; the caller gets
    ///         the rest.
    uint256 public constant TOKEN_SUPPLY = 1_000_000e18;

    /// @notice TWAP observations the pool is asked to keep, for the 30-minute price window.
    uint16 public constant CARDINALITY_NEXT = 120;

    uint256 private constant Q96 = 1 << 96;

    IMarketFactory internal immutable MARKET_FACTORY;
    IUniswapV3PoolCreator internal immutable DEX_FACTORY;
    IERC20 internal immutable USDC;

    Launch[] internal _launches;

    /// The launch in progress: the only pool whose mint callback is paid, the token it is paid
    /// in and the caller whose tUSDC pays it. Cleared before the launch returns.
    address private transient _pool;
    address private transient _token;
    address private transient _payer;

    error ZeroAddress();
    error LaunchInProgress();
    error NotLaunchPool(address caller);
    error UsdcAboveLimit(uint256 owed);

    /// @param usdcPaid The tUSDC the caller paid into the position.
    event Launched(
        uint256 indexed index,
        address indexed creator,
        address indexed token,
        address pool,
        uint256 usdcPaid
    );

    /// @param marketFactory_ The market factory launched pools register with. The DEX factory
    ///        and tUSDC come from it, so the launcher cannot build a pool it would refuse.
    constructor(IMarketFactory marketFactory_) {
        if (address(marketFactory_) == address(0)) revert ZeroAddress();
        MARKET_FACTORY = marketFactory_;
        DEX_FACTORY = IUniswapV3PoolCreator(marketFactory_.dexFactory());
        USDC = marketFactory_.usdc();
    }

    /// @notice Launches a test token and its pool. The caller must first give this contract
    ///         an allowance of up to LAUNCH_USDC tUSDC.
    /// @return token The new token.
    /// @return pool Its tUSDC pool, registered with the market factory.
    function launch() external returns (address token, address pool) {
        if (_pool != address(0)) revert LaunchInProgress();
        uint256 number = _launches.length + 1;
        string memory n = Strings.toString(number);
        // The caller and block in the salt, so nobody can create this token's pool in advance.
        // A deployment salt, not randomness.
        // forge-lint: disable-next-line(weak-prng)
        bytes32 salt = keccak256(abi.encode(msg.sender, block.number, number));
        token = address(
            new TestToken{salt: salt}(
                string.concat("Okean Test Token ", n),
                string.concat("OTT", n),
                TOKEN_SUPPLY,
                address(this)
            )
        );

        // Every call below goes to the Uniswap v3 factory the market factory accepts, the pool
        // it just created, the new token or tUSDC. None can reach back into this launch but the
        // pool's own mint callback, which the launch state below exists to allow. The pool and
        // token come from creations that succeeded in this call, so neither is zero.
        // slither-disable-start reentrancy-benign,reentrancy-no-eth,reentrancy-events,missing-zero-check
        // forge-lint: disable-start(reentrancy-no-eth,reentrancy-events)
        pool = DEX_FACTORY.createPool(token, address(USDC), POOL_FEE);
        bool usdcIsToken1 = address(USDC) > token;
        int24 tick = usdcIsToken1 ? INITIAL_TICK : -INITIAL_TICK;
        IUniswapV3PoolMint launchPool = IUniswapV3PoolMint(pool);
        launchPool.initialize(TickMath.getSqrtPriceAtTick(tick));

        _pool = pool;
        _token = token;
        _payer = msg.sender;
        (uint256 amount0, uint256 amount1) = launchPool.mint(
            address(this), tick - RANGE_TICKS, tick + RANGE_TICKS, launchLiquidity(usdcIsToken1), ""
        );
        _pool = address(0);
        _token = address(0);
        _payer = address(0);

        MARKET_FACTORY.registerPool(pool, CARDINALITY_NEXT);
        _launches.push(Launch({token: token, pool: pool, creator: msg.sender}));
        emit Launched(number - 1, msg.sender, token, pool, usdcIsToken1 ? amount1 : amount0);
        IERC20(token).safeTransfer(msg.sender, IERC20(token).balanceOf(address(this)));
        // forge-lint: disable-end(reentrancy-no-eth,reentrancy-events)
        // slither-disable-end reentrancy-benign,reentrancy-no-eth,reentrancy-events,missing-zero-check
    }

    /// @notice Pays the launch in progress's pool for its position: the new token from this
    ///         contract's supply, tUSDC from the launch's caller, at most LAUNCH_USDC. Reverts
    ///         for any other caller and outside a launch.
    function uniswapV3MintCallback(uint256 amount0Owed, uint256 amount1Owed, bytes calldata)
        external
    {
        address pool = _pool;
        if (pool == address(0) || msg.sender != pool) revert NotLaunchPool(msg.sender);
        address token = _token;
        bool usdcIsToken1 = address(USDC) > token;
        (uint256 usdcOwed, uint256 tokenOwed) =
            usdcIsToken1 ? (amount1Owed, amount0Owed) : (amount0Owed, amount1Owed);
        if (usdcOwed > LAUNCH_USDC) revert UsdcAboveLimit(usdcOwed);
        // The payer is the caller of the launch in progress, set by launch() itself.
        // slither-disable-start arbitrary-send-erc20
        // forge-lint: disable-next-line(arbitrary-send-erc20)
        USDC.safeTransferFrom(_payer, pool, usdcOwed);
        // slither-disable-end arbitrary-send-erc20
        IERC20(token).safeTransfer(pool, tokenOwed);
    }

    /// @notice The position's liquidity: the most whose tUSDC side, at the start price, is at
    ///         most LAUNCH_USDC.
    function launchLiquidity(bool usdcIsToken1) public pure returns (uint128) {
        if (usdcIsToken1) {
            // amount1 = L * (sqrt(P) - sqrt(P lower)) / Q96
            uint256 p = TickMath.getSqrtPriceAtTick(INITIAL_TICK);
            uint256 lower = TickMath.getSqrtPriceAtTick(INITIAL_TICK - RANGE_TICKS);
            // About 2.4e18 for these constants.
            // forge-lint: disable-next-line(unsafe-typecast)
            return uint128(Math.mulDiv(LAUNCH_USDC, Q96, p - lower));
        }
        // amount0 = L * Q96 * (sqrt(P upper) - sqrt(P)) / (sqrt(P upper) * sqrt(P)). One unit
        // of tUSDC is held back for the pool's two upward roundings.
        uint256 sp = TickMath.getSqrtPriceAtTick(-INITIAL_TICK);
        uint256 upper = TickMath.getSqrtPriceAtTick(-INITIAL_TICK + RANGE_TICKS);
        // About 2.4e18 for these constants.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint128(Math.mulDiv(Math.mulDiv(LAUNCH_USDC - 1, sp, Q96), upper, upper - sp));
    }

    /// @notice How many launches there have been.
    function launchCount() external view returns (uint256) {
        return _launches.length;
    }

    /// @notice Launch `index`, oldest first: the token, its pool and who launched it.
    function launchAt(uint256 index) external view returns (Launch memory) {
        return _launches[index];
    }

    function marketFactory() external view returns (IMarketFactory) {
        return MARKET_FACTORY;
    }

    function dexFactory() external view returns (address) {
        return address(DEX_FACTORY);
    }

    function usdc() external view returns (IERC20) {
        return USDC;
    }
}
