// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketDeployer} from "../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../src/factory/MarketFactory.sol";
import {ElysiumChains} from "../src/config/ElysiumChains.sol";
import {ChainBlock} from "./ChainBlock.sol";
import {ElysiumMainnet} from "./ElysiumMainnet.sol";
import {MainnetDeployments} from "./MainnetDeployments.sol";
import {UniswapV3Artifacts} from "./UniswapV3Artifacts.sol";
import {IBridgedToken} from "./interfaces/IBridgedToken.sol";
import {IUniswapV3FactoryAdmin} from "./interfaces/IUniswapV3Deployed.sol";

/// @notice Deploys Okean Perps to Elysium mainnet and writes deployments/99901.json. Refuses
///         every other chain. Deploys only the market deployer and the market factory (with the
///         linked pool band library), on Uniswap's official Elysium v3 factory and the canonical
///         USDC on Elysium. Both are checked on-chain before anything is deployed.
/// @dev Reads from the environment, never from defaults: MAINNET_DEPLOYER_PRIVATE_KEY and
///      MAINNET_TREASURY_ADDRESS, kept apart from the testnet settings. Run with --sender set to
///      the deployer, so the linked library is deployed from the same account:
///      forge script script/DeployMainnet.s.sol --rpc-url elysium_mainnet --broadcast
///      --sender <deployer address>
contract DeployMainnet is Script {
    struct Config {
        uint256 deployerKey;
        address treasury;
    }

    error WrongChain(uint256 chainId);
    error SenderNotDeployer(address deployer, address sender);
    error ZeroAddress(string what);
    error SameAccount(string what);
    error NotOfficialFactory(address factory);
    error NotCanonicalUsdc(address usdc);
    error WrongWiring(string what);

    function run() external returns (MainnetDeployments.Addresses memory a) {
        Config memory c = Config({
            deployerKey: vm.envUint("MAINNET_DEPLOYER_PRIVATE_KEY"),
            treasury: vm.envAddress("MAINNET_TREASURY_ADDRESS")
        });
        address deployer = vm.addr(c.deployerKey);
        if (msg.sender != deployer) revert SenderNotDeployer(deployer, msg.sender);
        a = deploy(c);
        MainnetDeployments.write(a);
    }

    /// @notice Checks the external contracts, deploys with `c` and checks the wiring; writes
    ///         nothing.
    function deploy(Config memory c) public returns (MainnetDeployments.Addresses memory a) {
        if (block.chainid != ElysiumChains.MAINNET_CHAIN_ID) revert WrongChain(block.chainid);
        address deployer = vm.addr(c.deployerKey);
        if (c.treasury == address(0)) revert ZeroAddress("MAINNET_TREASURY_ADDRESS");
        if (c.treasury == deployer) {
            revert SameAccount("MAINNET_TREASURY_ADDRESS is the deployer");
        }
        checkExternal();

        a.deployBlock = ChainBlock.number();
        a.uniswapV3Factory = ElysiumMainnet.UNISWAP_V3_FACTORY;
        vm.startBroadcast(c.deployerKey);
        // The market deployer is bound to the factory created right after it.
        address predicted = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 1);
        MarketDeployer marketDeployer = new MarketDeployer(predicted);
        MarketFactory marketFactory = new MarketFactory(
            IERC20(ElysiumMainnet.USDC), c.treasury, a.uniswapV3Factory, marketDeployer
        );
        vm.stopBroadcast();
        a.marketDeployer = address(marketDeployer);
        a.marketFactory = address(marketFactory);

        if (marketDeployer.factory() != a.marketFactory) revert WrongWiring("MarketDeployer");
        if (address(marketFactory.marketDeployer()) != a.marketDeployer) {
            revert WrongWiring("MarketFactory.marketDeployer");
        }
        if (address(marketFactory.usdc()) != ElysiumMainnet.USDC) {
            revert WrongWiring("MarketFactory.usdc");
        }
        if (marketFactory.dexFactory() != a.uniswapV3Factory) {
            revert WrongWiring("MarketFactory.dexFactory");
        }
        if (marketFactory.treasury() != c.treasury) revert WrongWiring("MarketFactory.treasury");
    }

    /// @notice Reverts unless the Uniswap v3 factory runs the official v3 factory code with
    ///         its standard 0.3% tier, and USDC is the 6-decimal token Elysium's ERC-20 gateway
    ///         mints against USDC on HyperEVM.
    function checkExternal() public view {
        address factory = ElysiumMainnet.UNISWAP_V3_FACTORY;
        if (
            !UniswapV3Artifacts.isOfficialFactory(factory)
                || IUniswapV3FactoryAdmin(factory).feeAmountTickSpacing(3000) != 60
        ) revert NotOfficialFactory(factory);

        IBridgedToken usdc = IBridgedToken(ElysiumMainnet.USDC);
        if (
            address(usdc).code.length == 0 || usdc.decimals() != 6
                || usdc.l2Gateway() != ElysiumMainnet.ERC20_GATEWAY
                || usdc.l1Address() != ElysiumMainnet.HYPEREVM_USDC
        ) revert NotCanonicalUsdc(address(usdc));
    }
}
