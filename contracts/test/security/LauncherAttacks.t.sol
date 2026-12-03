// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {TestToken} from "../../src/test-tokens/TestToken.sol";
import {TestTokenLauncher} from "../../src/test-tokens/TestTokenLauncher.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {IUniswapV3FactoryAdmin} from "../../script/interfaces/IUniswapV3Deployed.sol";
import {RealUniswapBase, IUniswapV3PoolFull} from "../utils/RealUniswapBase.sol";

interface IPoolCreate {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address);
}

interface IPoolInitialize {
    function initialize(uint160 sqrtPriceX96) external;
}

/// @notice The test-token launcher gives no way around any market-factory rule, cannot spend
///         anyone's tUSDC but its caller's, and cannot reach markets; its liquidity is locked.
///         All against the official Uniswap v3 contracts.
contract LauncherAttacksTest is RealUniswapBase {
    address internal alice = makeAddr("alice");
    address internal mallory = makeAddr("mallory");

    MarketTiers.Tier internal constant GUARDED = MarketTiers.Tier.Guarded;
    MarketTiers.Tier internal constant STANDARD = MarketTiers.Tier.Standard;

    function _create(address who, address pool, MarketTiers.Tier tier)
        internal
        returns (address market)
    {
        uint256 stake = MarketTiers.params(tier).minCreatorStake;
        deal(address(usdc), who, usdc.balanceOf(who) + stake);
        vm.prank(who);
        usdc.approve(address(factory), stake);
        vm.prank(who);
        (market,) = factory.createMarket(pool, tier, stake);
    }

    function _expectCreateReverts(address pool, MarketTiers.Tier tier, bytes memory reason)
        internal
    {
        uint256 stake = MarketTiers.params(tier).minCreatorStake;
        deal(address(usdc), alice, stake);
        vm.prank(alice);
        usdc.approve(address(factory), stake);
        vm.expectRevert(reason);
        vm.prank(alice);
        factory.createMarket(pool, tier, stake);
    }

    // ------------------------------------------------------------------ age

    /// A launched pool waits the full watch period like any other: Guarded for 24 hours,
    /// Standard for 7 days.
    function test_LaunchedPoolWaitsTheWatchPeriod() public {
        (, address pool) = _launch(alice);
        uint256 guardedAt = block.timestamp + MarketTiers.params(GUARDED).minPoolAge;
        uint256 standardAt = block.timestamp + MarketTiers.params(STANDARD).minPoolAge;

        _expectCreateReverts(
            pool, GUARDED, abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, guardedAt)
        );
        vm.warp(guardedAt - 1);
        _expectCreateReverts(
            pool, GUARDED, abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, guardedAt)
        );
        vm.warp(standardAt - 1);
        _expectCreateReverts(
            pool, STANDARD, abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, standardAt)
        );
        vm.warp(guardedAt);
        _create(alice, pool, GUARDED);
    }

    // ---------------------------------------------------------------- depth

    /// A launched pool is never deep enough for Standard.
    function test_LaunchedPoolCannotReachStandard() public {
        (, address pool) = _launch(alice);
        vm.warp(block.timestamp + MarketTiers.params(STANDARD).minPoolAge);
        (uint256 cost,) = factory.preview(pool, STANDARD);
        _expectCreateReverts(
            pool,
            STANDARD,
            abi.encodeWithSelector(
                IMarketFactory.InsufficientDepth.selector,
                cost,
                MarketTiers.params(STANDARD).minMoveCost
            )
        );
    }

    /// Liquidity added in the launch block of the market cannot raise the depth the factory
    /// reads: it has had no time in the time-weighted readings.
    function test_LiquidityAddedJustBeforeCreateDoesNotCount() public {
        (address token, address pool) = _launch(alice);
        vm.warp(block.timestamp + MarketTiers.params(STANDARD).minPoolAge);
        (uint256 before,) = factory.preview(pool, STANDARD);

        int24 t = _tick(pool) / 60 * 60;
        _mintTo(pool, token, t - 6000, t + 6000, 1e24);
        (uint256 afterAdd,) = factory.preview(pool, STANDARD);
        assertEq(afterAdd, before);
        assertLt(afterAdd, MarketTiers.params(STANDARD).minMoveCost);
    }

    /// Both sides of a launched pool are equally deep: pushing the price 2% down costs as
    /// much as pushing it 2% up.
    function test_LaunchedPoolIsDeepBothWays() public {
        (address token, address pool) = _launch(alice);
        uint256 snap = vm.snapshotState();
        // Up: buy the token with tUSDC until the price is 2% higher.
        uint256 usdcUp = _usdcToMove(pool, token, true);
        vm.revertToState(snap);
        uint256 usdcDown = _usdcToMove(pool, token, false);
        // Down is paid in tokens: its tUSDC value at the start price is within 1% of up.
        assertApproxEqRel(usdcDown, usdcUp, 0.01e18);
    }

    // ------------------------------------------------------------ genuine pool

    /// The launcher takes its DEX and tUSDC from the market factory, so it can only build
    /// pools that factory accepts; a pool from another Uniswap v3 factory is refused.
    function test_LauncherCannotUseAnotherDex() public {
        assertEq(launcher.dexFactory(), factory.dexFactory());
        assertEq(address(launcher.usdc()), address(factory.usdc()));

        address otherDex = UniswapV3Artifacts.deployFactory();
        TestToken t = new TestToken("X", "X", 1e24, address(this));
        address pool = IPoolCreate(otherDex).createPool(address(t), address(usdc), 3000);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.NotGenuinePool.selector, pool));
        factory.registerPool(pool, 0);
    }

    // ------------------------------------------------------------- callback

    /// The mint callback pays nobody outside a launch: not an account, not the pool of an
    /// earlier launch. A launch hands control to no other contract, so no other caller can
    /// reach the callback while one is in progress.
    function test_CallbackRefusesEveryCallerOutsideALaunch() public {
        (, address pool) = _launch(alice);
        deal(address(usdc), alice, 50_000e6);
        vm.prank(alice);
        usdc.approve(address(launcher), type(uint256).max);

        vm.expectRevert(abi.encodeWithSelector(TestTokenLauncher.NotLaunchPool.selector, mallory));
        vm.prank(mallory);
        launcher.uniswapV3MintCallback(0, 50_000e6, "");

        vm.expectRevert(abi.encodeWithSelector(TestTokenLauncher.NotLaunchPool.selector, pool));
        vm.prank(pool);
        launcher.uniswapV3MintCallback(50_000e6, 50_000e6, "");

        assertEq(usdc.balanceOf(alice), 50_000e6);
    }

    /// A standing approval to the launcher is spent only by that account's own launches.
    function test_StandingApprovalIsNotSpendableByOthers() public {
        deal(address(usdc), alice, 100_000e6);
        vm.prank(alice);
        usdc.approve(address(launcher), type(uint256).max);

        _launch(mallory);
        assertEq(usdc.balanceOf(alice), 100_000e6);
    }

    /// A launch never takes more than LAUNCH_USDC, even with a larger approval.
    function test_LaunchTakesAtMostLaunchUsdc() public {
        deal(address(usdc), alice, 100_000e6);
        vm.startPrank(alice);
        usdc.approve(address(launcher), type(uint256).max);
        launcher.launch();
        vm.stopPrank();
        assertGe(usdc.balanceOf(alice), 100_000e6 - launcher.LAUNCH_USDC());
    }

    // ------------------------------------------------------------ front-running

    /// Creating and pricing the pool of the token a caller's launch would deploy, in an
    /// earlier block, does not block it: the token address depends on the launch's block.
    function test_PoolCreatedInAdvanceDoesNotBlock() public {
        address predicted = _predictToken(alice, block.number, 1);
        address squat = IPoolCreate(dex).createPool(predicted, address(usdc), 3000);
        IPoolInitialize(squat).initialize(1 << 96);
        vm.roll(block.number + 1);

        (address token, address pool) = _launch(alice);
        assertTrue(token != predicted);
        assertTrue(pool != squat);
        assertEq(_tick(pool), _startTick(pool));
    }

    // ----------------------------------------------------------------- locked

    /// Nobody can take the launched position out: not a stranger, not the launch's caller.
    /// The launcher itself has no burn or collect (see its surface below).
    function test_LaunchedLiquidityIsLocked() public {
        (, address pool) = _launch(alice);
        IUniswapV3PoolFull p = IUniswapV3PoolFull(pool);
        uint128 l = p.liquidity();
        int24 t = _startTick(pool);
        int24 r = launcher.RANGE_TICKS();

        address[2] memory who = [alice, mallory];
        for (uint256 i; i < 2; ++i) {
            vm.prank(who[i]);
            vm.expectRevert();
            p.burn(t - r, t + r, l);
            vm.prank(who[i]);
            (uint128 c0, uint128 c1) =
                p.collect(who[i], t - r, t + r, type(uint128).max, type(uint128).max);
            assertEq(c0, 0);
            assertEq(c1, 0);
        }
        assertEq(p.liquidity(), l);
        (uint128 owned,,,,) = p.positions(_positionKey(address(launcher), t - r, t + r));
        assertEq(owned, l);
    }

    // ----------------------------------------------------------- registration

    /// The launcher's registration records what a direct one in the same block would, and
    /// the pool cannot be registered again.
    function test_RegistrationIsTheFactorysOwn() public {
        (address token, address pool) = _launch(alice);
        IMarketFactory.Registration memory reg = factory.registration(pool);
        uint32[] memory zero = new uint32[](1);
        (int56[] memory ticks, uint160[] memory spl) = IUniswapV3PoolFull(pool).observe(zero);
        assertEq(reg.registeredAt, block.timestamp);
        assertEq(reg.tickCumulative, ticks[0]);
        assertEq(reg.secondsPerLiquidityX128, spl[0]);
        assertEq(reg.token, token);
        assertEq(reg.usdcIsToken1, _usdcIsToken1(pool));

        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.AlreadyRegistered.selector, pool));
        factory.registerPool(pool, 0);
    }

    // --------------------------------------------------------------- surface

    /// The launcher's whole external surface: launch, the mint callback and views. No owner,
    /// setter, burn, collect, or call into markets.
    function test_LauncherSurface() public view {
        string memory path =
            string.concat(vm.projectRoot(), "/out/TestTokenLauncher.sol/TestTokenLauncher.json");
        string[] memory fns = vm.parseJsonKeys(vm.readFile(path), ".methodIdentifiers");
        string[14] memory allowed = [
            "CARDINALITY_NEXT()",
            "INITIAL_TICK()",
            "LAUNCH_USDC()",
            "POOL_FEE()",
            "RANGE_TICKS()",
            "TOKEN_SUPPLY()",
            "dexFactory()",
            "launch()",
            "launchAt(uint256)",
            "launchCount()",
            "launchLiquidity(bool)",
            "marketFactory()",
            "uniswapV3MintCallback(uint256,uint256,bytes)",
            "usdc()"
        ];
        assertEq(fns.length, allowed.length, "launcher: function count changed");
        for (uint256 i; i < fns.length; ++i) {
            bool found;
            for (uint256 j; j < allowed.length && !found; ++j) {
                found = keccak256(bytes(fns[i])) == keccak256(bytes(allowed[j]));
            }
            assertTrue(found, string.concat("launcher: unreviewed function ", fns[i]));
        }
    }

    // -------------------------------------------------------------- helpers

    function _predictToken(address caller, uint256 blockNumber, uint256 number)
        internal
        view
        returns (address)
    {
        string memory n = vm.toString(number);
        bytes memory init = abi.encodePacked(
            type(TestToken).creationCode,
            abi.encode(
                string.concat("Okean Test Token ", n),
                string.concat("OTT", n),
                launcher.TOKEN_SUPPLY(),
                address(launcher)
            )
        );
        return vm.computeCreate2Address(
            keccak256(abi.encode(caller, blockNumber, number)), keccak256(init), address(launcher)
        );
    }

    /// tUSDC value of the trade that moves `pool`'s token price 2% up (paid in tUSDC) or down
    /// (paid in tokens, valued at the start price).
    function _usdcToMove(address pool, address token, bool up) internal returns (uint256) {
        bool usdcIsToken1 = _usdcIsToken1(pool);
        int24 start = _tick(pool);
        // The token's price rises with the tick when tUSDC is token1.
        int24 target = (up == usdcIsToken1) ? start + 198 : start - 198;
        uint256 lo;
        uint256 hi = 200_000e6;
        // Binary search on the amount in, on a fresh state each time.
        for (uint256 i; i < 40; ++i) {
            uint256 mid = (lo + hi) / 2;
            uint256 snap = vm.snapshotState();
            uint256 amountIn = up ? mid : mid * 1e12;
            _swap(mallory, up ? address(usdc) : token, up ? token : address(usdc), amountIn);
            int24 reached = _tick(pool);
            vm.revertToState(snap);
            bool far = (target > start) ? reached >= target : reached <= target;
            if (far) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    function _mintTo(address pool, address token, int24 lower, int24 upper, uint128 amount)
        internal
    {
        deal(token, address(this), 1e30);
        deal(address(usdc), address(this), 1e18);
        _minting = pool;
        IUniswapV3PoolFull(pool).mint(address(this), lower, upper, amount, "");
        _minting = address(0);
    }

    address internal _minting;

    function uniswapV3MintCallback(uint256 amount0, uint256 amount1, bytes calldata) external {
        require(msg.sender == _minting, "not minting");
        IUniswapV3PoolFull p = IUniswapV3PoolFull(msg.sender);
        if (amount0 > 0) IERC20(p.token0()).transfer(msg.sender, amount0);
        if (amount1 > 0) IERC20(p.token1()).transfer(msg.sender, amount1);
    }
}
