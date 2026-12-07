// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {MarketDeployer} from "../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../src/factory/MarketFactory.sol";
import {ChainBlock} from "./ChainBlock.sol";
import {RobinhoodDeployments} from "./RobinhoodDeployments.sol";
import {RobinhoodMainnet} from "./RobinhoodMainnet.sol";
import {UniswapV3Artifacts} from "./UniswapV3Artifacts.sol";
import {IUniswapV3FactoryAdmin} from "./interfaces/IUniswapV3Deployed.sol";

/// @notice Deploys Okean Perps to Robinhood Chain mainnet and writes deployments/4663.json.
///         Refuses every other chain. Deploys only the market deployer and the market factory
///         (with the linked pool band library), on Uniswap's official Robinhood Chain v3
///         factory and USDG, the chain's listed dollar stablecoin. Both are checked on-chain
///         before anything is deployed. Gas is paid in ETH.
/// @dev Reads from the environment, never from defaults: ROBINHOOD_DEPLOYER_PRIVATE_KEY and
///      ROBINHOOD_TREASURY_ADDRESS, kept apart from the Elysium settings. Run with --sender set
///      to the deployer, so the linked library is deployed from the same account:
///      forge script script/DeployRobinhood.s.sol --rpc-url robinhood_mainnet --broadcast
///      --sender <deployer address>
contract DeployRobinhood is Script {
    struct Config {
        uint256 deployerKey;
        address treasury;
    }

    error WrongChain(uint256 chainId);
    error SenderNotDeployer(address deployer, address sender);
    error ZeroAddress(string what);
    error SameAccount(string what);
    error NotOfficialFactory(address factory);
    error NotOfficialStablecoin(address stablecoin);
    error WrongWiring(string what);

    function run() external returns (RobinhoodDeployments.Addresses memory a) {
        Config memory c = Config({
            deployerKey: vm.envUint("ROBINHOOD_DEPLOYER_PRIVATE_KEY"),
            treasury: vm.envAddress("ROBINHOOD_TREASURY_ADDRESS")
        });
        address deployer = vm.addr(c.deployerKey);
        if (msg.sender != deployer) revert SenderNotDeployer(deployer, msg.sender);
        a = deploy(c);
        RobinhoodDeployments.write(a);
    }

    /// @notice Checks the external contracts, deploys with `c` and checks the wiring; writes
    ///         nothing.
    function deploy(Config memory c) public returns (RobinhoodDeployments.Addresses memory a) {
        if (block.chainid != RobinhoodMainnet.CHAIN_ID) revert WrongChain(block.chainid);
        address deployer = vm.addr(c.deployerKey);
        if (c.treasury == address(0)) revert ZeroAddress("ROBINHOOD_TREASURY_ADDRESS");
        if (c.treasury == deployer) {
            revert SameAccount("ROBINHOOD_TREASURY_ADDRESS is the deployer");
        }
        checkExternal();

        // Robinhood Chain's own block number: there block.number is the parent chain's.
        a.deployBlock = ChainBlock.number();
        a.uniswapV3Factory = RobinhoodMainnet.UNISWAP_V3_FACTORY;
        vm.startBroadcast(c.deployerKey);
        // The market deployer is bound to the factory created right after it.
        address predicted = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 1);
        MarketDeployer marketDeployer = new MarketDeployer(predicted);
        MarketFactory marketFactory = new MarketFactory(
            IERC20(RobinhoodMainnet.USDG), c.treasury, a.uniswapV3Factory, marketDeployer
        );
        vm.stopBroadcast();
        a.marketDeployer = address(marketDeployer);
        a.marketFactory = address(marketFactory);

        if (marketDeployer.factory() != a.marketFactory) revert WrongWiring("MarketDeployer");
        if (address(marketFactory.marketDeployer()) != a.marketDeployer) {
            revert WrongWiring("MarketFactory.marketDeployer");
        }
        if (address(marketFactory.usdc()) != RobinhoodMainnet.USDG) {
            revert WrongWiring("MarketFactory.usdc");
        }
        if (marketFactory.dexFactory() != a.uniswapV3Factory) {
            revert WrongWiring("MarketFactory.dexFactory");
        }
        if (marketFactory.treasury() != c.treasury) revert WrongWiring("MarketFactory.treasury");
    }

    /// @notice Reverts unless the Uniswap v3 factory runs the official v3 factory code with
    ///         its standard 0.3% tier, and the stablecoin is USDG with the 6 decimals every
    ///         market amount assumes.
    function checkExternal() public view {
        address factory = RobinhoodMainnet.UNISWAP_V3_FACTORY;
        if (
            !UniswapV3Artifacts.isOfficialFactory(factory)
                || IUniswapV3FactoryAdmin(factory).feeAmountTickSpacing(3000) != 60
        ) revert NotOfficialFactory(factory);

        IERC20Metadata usdg = IERC20Metadata(RobinhoodMainnet.USDG);
        if (
            address(usdg).code.length == 0 || usdg.decimals() != 6
                || keccak256(bytes(usdg.symbol())) != keccak256("USDG")
        ) revert NotOfficialStablecoin(address(usdg));
    }
}
