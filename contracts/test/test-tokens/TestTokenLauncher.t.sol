// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolBand} from "../../src/pricing/PoolBand.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {IUniswapV3PoolTicks} from "../../src/pricing/interfaces/IUniswapV3PoolTicks.sol";
import {TestTokenLauncher} from "../../src/test-tokens/TestTokenLauncher.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {RealUniswapBase, IUniswapV3PoolFull} from "../utils/RealUniswapBase.sol";

/// @notice The test-token launcher against the official Uniswap v3 contracts and our market
///         factory.
contract TestTokenLauncherTest is RealUniswapBase {
    address internal alice = makeAddr("alice");

    event Launched(
        uint256 indexed index,
        address indexed creator,
        address indexed token,
        address pool,
        uint256 usdcPaid
    );

    function test_ConstantsAndWiring() public view {
        assertEq(launcher.POOL_FEE(), 3000);
        assertEq(launcher.INITIAL_TICK() % 60, 0);
        assertEq(launcher.RANGE_TICKS() % 60, 0);
        // The position reaches past the 2% band the factory reads, both ways.
        assertGt(launcher.RANGE_TICKS(), PoolDepth.MOVE_TICKS);
        assertEq(address(launcher.marketFactory()), address(factory));
        assertEq(launcher.dexFactory(), dex);
        assertEq(address(launcher.usdc()), address(usdc));
        // One faucet claim covers a launch and its Guarded stake.
        assertLe(
            launcher.LAUNCH_USDC() + MarketTiers.params(MarketTiers.Tier.Guarded).minCreatorStake,
            usdc.FAUCET_AMOUNT()
        );
    }

    /// One launch: a fresh token, a genuine pool at the start price, one locked position of the
    /// expected liquidity on both sides, the rest of the supply with the caller, the pool
    /// registered, and at most LAUNCH_USDC taken.
    function test_Launch() public {
        uint256 gasBefore = gasleft();
        (address token, address pool) = _launch(alice);
        // Token, pool, position, registration and the pool's 120 observation slots: about
        // 8.65 million gas. A regression bound for optimized builds; coverage builds without
        // the optimizer, so the bound does not apply there.
        if (!vm.isContext(VmSafe.ForgeContext.Coverage)) {
            assertLt(gasBefore - gasleft(), 9_000_000);
        }

        assertEq(IERC20Metadata(token).name(), "Okean Test Token 1");
        assertEq(IERC20Metadata(token).symbol(), "OTT1");
        assertEq(IERC20Metadata(token).decimals(), 18);
        assertEq(IERC20(token).totalSupply(), launcher.TOKEN_SUPPLY());

        assertEq(pool, UniswapV3Artifacts.poolAddress(dex, token, address(usdc), 3000));
        assertEq(_tick(pool), _startTick(pool));

        IUniswapV3PoolFull p = IUniswapV3PoolFull(pool);
        uint128 l = launcher.launchLiquidity(_usdcIsToken1(pool));
        assertEq(p.liquidity(), l);
        int24 t = _startTick(pool);
        int24 r = launcher.RANGE_TICKS();
        (uint128 owned,,,,) = p.positions(_positionKey(address(launcher), t - r, t + r));
        assertEq(owned, l);

        uint256 paid = launcher.LAUNCH_USDC() - usdc.balanceOf(alice);
        assertEq(usdc.balanceOf(pool), paid);
        assertLe(paid, launcher.LAUNCH_USDC());
        assertGe(paid, launcher.LAUNCH_USDC() - 1e6);
        assertEq(IERC20(token).balanceOf(alice) + IERC20(token).balanceOf(pool), 1_000_000e18);
        assertEq(IERC20(token).balanceOf(address(launcher)), 0);
        assertEq(usdc.allowance(alice, address(launcher)), launcher.LAUNCH_USDC() - paid);

        IMarketFactory.Registration memory reg = factory.registration(pool);
        assertEq(reg.registeredAt, block.timestamp);
        assertEq(reg.token, token);
        (,,,, uint16 cardinalityNext,,) = p.slot0();
        assertEq(cardinalityNext, launcher.CARDINALITY_NEXT());

        assertEq(launcher.launchCount(), 1);
        TestTokenLauncher.Launch memory rec = launcher.launchAt(0);
        assertEq(rec.token, token);
        assertEq(rec.pool, pool);
        assertEq(rec.creator, alice);
    }

    function test_LaunchEmits() public {
        vm.recordLogs();
        (address token, address pool) = _launch(alice);
        uint256 paid = launcher.LAUNCH_USDC() - usdc.balanceOf(alice);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(launcher)) continue;
            ++found;
            assertEq(logs[i].topics[0], Launched.selector);
            assertEq(logs[i].topics[1], bytes32(0));
            assertEq(logs[i].topics[2], bytes32(uint256(uint160(alice))));
            assertEq(logs[i].topics[3], bytes32(uint256(uint160(token))));
            assertEq(logs[i].data, abi.encode(pool, paid));
        }
        assertEq(found, 1);
    }

    /// Launches by many callers land in both token orders; each one is at its start price,
    /// within LAUNCH_USDC, and reads its full liquidity within 2% both ways.
    function test_BothTokenOrders() public {
        bool sawToken1;
        bool sawToken0;
        for (uint256 i; i < 24 && !(sawToken0 && sawToken1); ++i) {
            address who = makeAddr(string.concat("tester", vm.toString(i)));
            (, address pool) = _launch(who);
            bool usdcIsToken1 = _usdcIsToken1(pool);
            if (usdcIsToken1) sawToken1 = true;
            else sawToken0 = true;
            assertEq(_tick(pool), _startTick(pool));
            assertLe(launcher.LAUNCH_USDC() - usdc.balanceOf(who), launcher.LAUNCH_USDC());
            uint128 l = IUniswapV3PoolFull(pool).liquidity();
            (bool ok, uint128 band) =
                PoolBand.bandLiquidity(IUniswapV3PoolTicks(pool), _tick(pool), l);
            assertTrue(ok);
            assertEq(band, l);
        }
        assertTrue(sawToken0 && sawToken1);
    }

    /// The tUSDC side of every launch is at most LAUNCH_USDC, from any caller in any block.
    function testFuzz_LaunchStaysWithinUsdc(address who, uint32 blockNumber) public {
        vm.assume(who != address(0) && who.code.length == 0 && who != address(launcher));
        vm.roll(bound(blockNumber, 1, type(uint32).max));
        uint256 before = usdc.balanceOf(who);
        (, address pool) = _launch(who);
        uint256 paid = before + launcher.LAUNCH_USDC() - usdc.balanceOf(who);
        assertLe(paid, launcher.LAUNCH_USDC());
        assertGe(paid, launcher.LAUNCH_USDC() - 1e6);
        assertEq(_tick(pool), _startTick(pool));
    }

    /// After the Guarded watch period the launched pool takes a Guarded market, with depth
    /// comfortably above the minimum, and the market's adapter updates on the real pool.
    function test_GuardedMarketLaunchesAfterWatch() public {
        (, address pool) = _launch(alice);
        MarketTiers.Params memory g = MarketTiers.params(MarketTiers.Tier.Guarded);
        vm.warp(block.timestamp + g.minPoolAge);
        (uint256 cost,) = factory.preview(pool, MarketTiers.Tier.Guarded);
        assertGe(cost, g.minMoveCost * 11 / 10);
        assertLt(cost, MarketTiers.params(MarketTiers.Tier.Standard).minMoveCost);

        deal(address(usdc), alice, g.minCreatorStake);
        vm.startPrank(alice);
        usdc.approve(address(factory), g.minCreatorStake);
        (address market, address adapter) =
            factory.createMarket(pool, MarketTiers.Tier.Guarded, g.minCreatorStake);
        vm.stopPrank();
        assertEq(factory.marketOf(pool), market);

        vm.warp(block.timestamp + 5 minutes);
        uint256 gasBefore = gasleft();
        PoolTwapAdapter(adapter).update();
        // The depth record's tick-table read included.
        assertLt(gasBefore - gasleft(), 150_000);
        assertGe(PoolTwapAdapter(adapter).recordedMoveCost(), g.minMoveCost * 11 / 10);
    }

    /// Swaps through the SwapRouter move the launched pool's price, and a 1% move leaves the
    /// position's edges outside the 2% band, so the depth reading holds.
    function test_SwapMovesPriceAndDepthHolds() public {
        (address token, address pool) = _launch(alice);
        int24 start = _tick(pool);
        address bob = makeAddr("bob");
        _swap(bob, address(usdc), token, 6000e6);
        int24 moved = _tick(pool);
        // Buying the token raises its price: the tick rises when tUSDC is token1.
        if (_usdcIsToken1(pool)) assertGt(moved, start + 60);
        else assertLt(moved, start - 60);
        // Still inside the drift the position allows.
        assertLt(moved > start ? moved - start : start - moved, launcher.RANGE_TICKS() - 198);
        assertGt(IERC20(token).balanceOf(bob), 0);

        vm.warp(block.timestamp + 1 days);
        (uint256 cost,) = factory.preview(pool, MarketTiers.Tier.Guarded);
        assertGe(cost, MarketTiers.params(MarketTiers.Tier.Guarded).minMoveCost);
    }
}
