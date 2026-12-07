// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IMarketFactory} from "../src/factory/IMarketFactory.sol";
import {MarketTiers} from "../src/market/MarketTiers.sol";
import {TestTokenLauncher} from "../src/test-tokens/TestTokenLauncher.sol";
import {Deployments} from "./Deployments.sol";

/// @notice Seeds the testnet demo markets from the deployer account, in two steps a day apart,
///         with the seed the test dollar token (tUSDC or tUSDG) minted to the deployer:
///         1. `launch()`: launches test tokens until the deployer has launched DEMO_MARKETS.
///         2. `create()`, once a launched pool has been watched for the Guarded tier's age:
///            launches a Guarded market on each of the deployer's pools that has none, with the
///            tier's minimum stake.
///         Both can be rerun: they skip what is already done. Demo markets are found like any
///         other, from the market factory; nothing is added to the deployment file.
/// @dev Reads DEPLOYER_PRIVATE_KEY and the chain's file: deployments/99801.json on Elysium
///      testnet, deployments/46630.json on Robinhood Chain testnet.
///      forge script script/SeedDemoMarkets.s.sol --sig "launch()" --rpc-url elysium_testnet
///      --broadcast --sender <deployer address>
contract SeedDemoMarkets is Script {
    uint256 public constant DEMO_MARKETS = 3;
    MarketTiers.Tier public constant DEMO_TIER = MarketTiers.Tier.Guarded;

    error WrongChain(uint256 chainId);
    error NotEnoughUsdc(uint256 balance, uint256 needed);

    function launch() external returns (uint256 launched) {
        Deployments.Addresses memory a = Deployments.read();
        return launchDemos(vm.envUint("DEPLOYER_PRIVATE_KEY"), a);
    }

    function create() external returns (uint256 created) {
        Deployments.Addresses memory a = Deployments.read();
        return createDemoMarkets(vm.envUint("DEPLOYER_PRIVATE_KEY"), a);
    }

    /// @notice Launches test tokens from the deployer until it has launched DEMO_MARKETS.
    function launchDemos(uint256 key, Deployments.Addresses memory a)
        public
        returns (uint256 launched)
    {
        _checkChain();
        address deployer = vm.addr(key);
        TestTokenLauncher l = TestTokenLauncher(a.testTokenLauncher);
        uint256 have = _launchesBy(l, deployer).length;
        if (have >= DEMO_MARKETS) return 0;
        launched = DEMO_MARKETS - have;

        IERC20 usdc = IERC20(a.testUsdc);
        uint256 needed = launched * l.LAUNCH_USDC();
        uint256 balance = usdc.balanceOf(deployer);
        if (balance < needed) revert NotEnoughUsdc(balance, needed);
        vm.startBroadcast(key);
        for (uint256 i; i < launched; ++i) {
            usdc.approve(address(l), l.LAUNCH_USDC());
            l.launch();
        }
        vm.stopBroadcast();
    }

    /// @notice Launches a market on each of the deployer's launched pools that has none and
    ///         has been watched long enough.
    function createDemoMarkets(uint256 key, Deployments.Addresses memory a)
        public
        returns (uint256 created)
    {
        _checkChain();
        address deployer = vm.addr(key);
        IMarketFactory f = IMarketFactory(a.marketFactory);
        MarketTiers.Params memory p = f.tierParams(DEMO_TIER);
        address[] memory pools = _launchesBy(TestTokenLauncher(a.testTokenLauncher), deployer);

        IERC20 usdc = IERC20(a.testUsdc);
        vm.startBroadcast(key);
        for (uint256 i; i < pools.length; ++i) {
            if (f.marketOf(pools[i]) != address(0)) continue;
            if (block.timestamp < f.registration(pools[i]).registeredAt + p.minPoolAge) continue;
            uint256 balance = usdc.balanceOf(deployer);
            if (balance < p.minCreatorStake) revert NotEnoughUsdc(balance, p.minCreatorStake);
            usdc.approve(address(f), p.minCreatorStake);
            f.createMarket(pools[i], DEMO_TIER, p.minCreatorStake);
            ++created;
        }
        vm.stopBroadcast();
    }

    /// @dev The pools `creator` launched, oldest first.
    function _launchesBy(TestTokenLauncher l, address creator)
        internal
        view
        returns (address[] memory pools)
    {
        uint256 count = l.launchCount();
        pools = new address[](count);
        uint256 n;
        for (uint256 i; i < count; ++i) {
            TestTokenLauncher.Launch memory launched = l.launchAt(i);
            if (launched.creator == creator) pools[n++] = launched.pool;
        }
        assembly ("memory-safe") {
            mstore(pools, n)
        }
    }

    function _checkChain() internal view {
        if (!Deployments.isTestnet(block.chainid)) revert WrongChain(block.chainid);
    }
}
