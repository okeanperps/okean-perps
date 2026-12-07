// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IMarketFactory} from "../src/factory/IMarketFactory.sol";
import {MarketDeployer} from "../src/factory/MarketDeployer.sol";
import {TestTokenLauncher} from "../src/test-tokens/TestTokenLauncher.sol";
import {Deployments} from "./Deployments.sol";
import {UniswapV3Artifacts} from "./UniswapV3Artifacts.sol";
import {IUniswapV3FactoryAdmin, ISwapRouterImmutables} from "./interfaces/IUniswapV3Deployed.sol";

/// @notice Read-only check of the current testnet's deployment file (deployments/99801.json or
///         deployments/46630.json): the Uniswap v3 factory, SwapRouter and wrapped gas token
///         (HYPE or ETH) run the pinned packages' code exactly, the factory has no owner and its
///         stock fee tiers, every launched pool is the factory's own, and our contracts point at
///         them. Reverts on the first mismatch.
/// @dev forge script script/VerifyUniswapV3.s.sol --rpc-url elysium_testnet
///      (or --rpc-url robinhood_testnet)
contract VerifyUniswapV3 is Script {
    error NotOfficial(string name, address at);
    error FactoryHasOwner(address owner);
    error FeeTierChanged(uint24 fee, int24 tickSpacing);
    error WrongWiring(string what);
    error PoolNotGenuine(uint256 index, address pool);

    function run() external view {
        check(Deployments.read());
    }

    function check(Deployments.Addresses memory a) public view {
        address dex = a.uniswapV3Factory;
        if (!UniswapV3Artifacts.isOfficialFactory(dex)) {
            revert NotOfficial("UniswapV3Factory", dex);
        }
        if (!UniswapV3Artifacts.isOfficialWeth9(a.wrappedHype)) {
            revert NotOfficial("WrappedHYPE", a.wrappedHype);
        }
        if (!UniswapV3Artifacts.isOfficialRouter(a.uniswapV3SwapRouter, dex, a.wrappedHype)) {
            revert NotOfficial("UniswapV3SwapRouter", a.uniswapV3SwapRouter);
        }
        // The pool code the factory embeds is the package's.
        UniswapV3Artifacts.poolCreationCode();

        IUniswapV3FactoryAdmin f = IUniswapV3FactoryAdmin(dex);
        if (f.owner() != address(0)) revert FactoryHasOwner(f.owner());
        _checkFeeTier(f, 100, 0);
        _checkFeeTier(f, 500, 10);
        _checkFeeTier(f, 3000, 60);
        _checkFeeTier(f, 10_000, 200);

        _checkWiring(a);
        _checkPools(a);
    }

    function _checkFeeTier(IUniswapV3FactoryAdmin f, uint24 fee, int24 spacing) internal view {
        int24 actual = f.feeAmountTickSpacing(fee);
        if (actual != spacing) revert FeeTierChanged(fee, actual);
    }

    function _checkWiring(Deployments.Addresses memory a) internal view {
        IMarketFactory mf = IMarketFactory(a.marketFactory);
        if (mf.dexFactory() != a.uniswapV3Factory) revert WrongWiring("MarketFactory.dexFactory");
        if (address(mf.usdc()) != a.testUsdc) revert WrongWiring("MarketFactory.usdc");
        if (MarketDeployer(a.marketDeployer).factory() != a.marketFactory) {
            revert WrongWiring("MarketDeployer.factory");
        }
        TestTokenLauncher l = TestTokenLauncher(a.testTokenLauncher);
        if (address(l.marketFactory()) != a.marketFactory) {
            revert WrongWiring("TestTokenLauncher.marketFactory");
        }
        if (l.dexFactory() != a.uniswapV3Factory) {
            revert WrongWiring("TestTokenLauncher.dexFactory");
        }
        if (ISwapRouterImmutables(a.uniswapV3SwapRouter).factory() != a.uniswapV3Factory) {
            revert WrongWiring("SwapRouter.factory");
        }
        if (ISwapRouterImmutables(a.uniswapV3SwapRouter).WETH9() != a.wrappedHype) {
            revert WrongWiring("SwapRouter.WETH9");
        }
    }

    /// @dev Every launched pool sits at the address the factory derives from the pool's init
    ///      code hash, and the factory lists it.
    function _checkPools(Deployments.Addresses memory a) internal view {
        TestTokenLauncher l = TestTokenLauncher(a.testTokenLauncher);
        uint24 fee = l.POOL_FEE();
        IUniswapV3FactoryAdmin dexFactory = IUniswapV3FactoryAdmin(a.uniswapV3Factory);
        uint256 count = l.launchCount();
        for (uint256 i; i < count; ++i) {
            TestTokenLauncher.Launch memory launched = l.launchAt(i);
            address expected =
                UniswapV3Artifacts.poolAddress(a.uniswapV3Factory, launched.token, a.testUsdc, fee);
            address listed = dexFactory.getPool(launched.token, a.testUsdc, fee);
            if (launched.pool != expected || listed != expected) {
                revert PoolNotGenuine(i, launched.pool);
            }
        }
    }
}
