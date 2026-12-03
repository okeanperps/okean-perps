// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {TestTokenLauncher} from "../../src/test-tokens/TestTokenLauncher.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";

/// The pool calls the tests make beyond the launcher's own.
interface IUniswapV3PoolFull {
    function token0() external view returns (address);

    function token1() external view returns (address);

    function liquidity() external view returns (uint128);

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

    function positions(bytes32 key)
        external
        view
        returns (
            uint128 liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        );

    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityX128);

    function mint(
        address recipient,
        int24 tickLower,
        int24 tickUpper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256 amount0, uint256 amount1);

    function burn(int24 tickLower, int24 tickUpper, uint128 amount)
        external
        returns (uint256 amount0, uint256 amount1);

    function collect(
        address recipient,
        int24 tickLower,
        int24 tickUpper,
        uint128 amount0Requested,
        uint128 amount1Requested
    ) external returns (uint128 amount0, uint128 amount1);
}

interface ISwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @notice The official Uniswap v3 factory, SwapRouter and WETH9, deployed from their pinned
///         packages, with our TestUSDC, market factory and test-token launcher on top.
abstract contract RealUniswapBase is Test {
    TestUSDC internal usdc;
    address internal dex;
    address internal weth9;
    address internal router;
    MarketDeployer internal marketDeployer;
    MarketFactory internal factory;
    TestTokenLauncher internal launcher;
    address internal treasury = makeAddr("treasury");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.roll(1000);
        usdc = new TestUSDC();
        weth9 = UniswapV3Artifacts.deployWeth9();
        dex = UniswapV3Artifacts.deployFactory();
        router = UniswapV3Artifacts.deployRouter(dex, weth9);
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        marketDeployer = new MarketDeployer(predicted);
        factory = new MarketFactory(IERC20(address(usdc)), treasury, dex, marketDeployer);
        launcher = new TestTokenLauncher(factory);
    }

    /// `who` launches a test token, with an allowance of exactly LAUNCH_USDC.
    function _launch(address who) internal returns (address token, address pool) {
        deal(address(usdc), who, usdc.balanceOf(who) + launcher.LAUNCH_USDC());
        vm.startPrank(who);
        usdc.approve(address(launcher), launcher.LAUNCH_USDC());
        (token, pool) = launcher.launch();
        vm.stopPrank();
    }

    /// `who` swaps `amountIn` of `tokenIn` for the pool's other token through the SwapRouter.
    function _swap(address who, address tokenIn, address tokenOut, uint256 amountIn)
        internal
        returns (uint256 out)
    {
        deal(tokenIn, who, IERC20(tokenIn).balanceOf(who) + amountIn);
        vm.startPrank(who);
        IERC20(tokenIn).approve(router, amountIn);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: tokenIn,
            tokenOut: tokenOut,
            fee: launcher.POOL_FEE(),
            recipient: who,
            deadline: block.timestamp,
            amountIn: amountIn,
            amountOutMinimum: 0,
            sqrtPriceLimitX96: 0
        });
        out = ISwapRouter(router).exactInputSingle(params);
        vm.stopPrank();
    }

    function _tick(address pool) internal view returns (int24 tick) {
        (, tick,,,,,) = IUniswapV3PoolFull(pool).slot0();
    }

    function _usdcIsToken1(address pool) internal view returns (bool) {
        return IUniswapV3PoolFull(pool).token1() == address(usdc);
    }

    /// The start tick the launcher uses for `pool`'s token order.
    function _startTick(address pool) internal view returns (int24) {
        return _usdcIsToken1(pool) ? launcher.INITIAL_TICK() : -launcher.INITIAL_TICK();
    }

    function _positionKey(address owner, int24 lower, int24 upper) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(owner, lower, upper));
    }
}
