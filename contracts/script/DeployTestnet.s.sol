// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketDeployer} from "../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../src/factory/MarketFactory.sol";
import {ElysiumChains} from "../src/config/ElysiumChains.sol";
import {TestUSDC} from "../src/test-tokens/TestUSDC.sol";
import {TestTokenLauncher} from "../src/test-tokens/TestTokenLauncher.sol";
import {Deployments} from "./Deployments.sol";
import {UniswapV3Artifacts} from "./UniswapV3Artifacts.sol";
import {VerifyUniswapV3} from "./VerifyUniswapV3.s.sol";
import {IUniswapV3FactoryAdmin} from "./interfaces/IUniswapV3Deployed.sol";

/// @notice Deploys Okean Perps to Elysium testnet and writes deployments/99801.json. Refuses
///         every other chain. In order: TestUSDC (seeding the deployer), wrapped HYPE, the
///         Uniswap v3 factory (owner then set to zero), the SwapRouter, the market deployer
///         and market factory, and the test-token launcher; then funds the keeper with HYPE
///         and checks the whole deployment before writing the file.
/// @dev Reads from the environment, never from defaults: DEPLOYER_PRIVATE_KEY, TREASURY_ADDRESS,
///      KEEPER_ADDRESS and KEEPER_FUNDING_WEI. Run with --sender set to the deployer, so the
///      linked libraries are deployed from the same account:
///      forge script script/DeployTestnet.s.sol --rpc-url elysium_testnet --broadcast
///      --sender <deployer address>
contract DeployTestnet is Script {
    struct Config {
        uint256 deployerKey;
        address treasury;
        address keeper;
        uint256 keeperFundingWei;
    }

    error WrongChain(uint256 chainId);
    error SenderNotDeployer(address deployer, address sender);
    error ZeroAddress(string what);
    error SameAccount(string what);
    error NoKeeperFunding();
    error KeeperFundingFailed();
    error FactoryOwnerNotCleared(address owner);

    function run() external returns (Deployments.Addresses memory a) {
        Config memory c = Config({
            deployerKey: vm.envUint("DEPLOYER_PRIVATE_KEY"),
            treasury: vm.envAddress("TREASURY_ADDRESS"),
            keeper: vm.envAddress("KEEPER_ADDRESS"),
            keeperFundingWei: vm.envUint("KEEPER_FUNDING_WEI")
        });
        address deployer = vm.addr(c.deployerKey);
        if (msg.sender != deployer) revert SenderNotDeployer(deployer, msg.sender);
        a = deploy(c);
        Deployments.write(a);
    }

    /// @notice Deploys everything with `c` and checks it; writes nothing.
    function deploy(Config memory c) public returns (Deployments.Addresses memory a) {
        if (block.chainid != ElysiumChains.TESTNET_CHAIN_ID) revert WrongChain(block.chainid);
        address deployer = vm.addr(c.deployerKey);
        _checkConfig(c, deployer);

        a.deployBlock = block.number;
        vm.startBroadcast(c.deployerKey);
        a.testUsdc = address(new TestUSDC());
        a.wrappedHype = UniswapV3Artifacts.deployWeth9();
        a.uniswapV3Factory = UniswapV3Artifacts.deployFactory();
        // Nobody can then add fee tiers or switch on a protocol fee.
        IUniswapV3FactoryAdmin(a.uniswapV3Factory).setOwner(address(0));
        a.uniswapV3SwapRouter = UniswapV3Artifacts.deployRouter(a.uniswapV3Factory, a.wrappedHype);

        // The market deployer is bound to the factory created right after it.
        address predicted = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 1);
        MarketDeployer marketDeployer = new MarketDeployer(predicted);
        MarketFactory marketFactory =
            new MarketFactory(IERC20(a.testUsdc), c.treasury, a.uniswapV3Factory, marketDeployer);
        a.marketDeployer = address(marketDeployer);
        a.marketFactory = address(marketFactory);
        a.testTokenLauncher = address(new TestTokenLauncher(marketFactory));

        (bool funded,) = c.keeper.call{value: c.keeperFundingWei}("");
        vm.stopBroadcast();
        if (!funded) revert KeeperFundingFailed();

        address owner = IUniswapV3FactoryAdmin(a.uniswapV3Factory).owner();
        if (owner != address(0)) revert FactoryOwnerNotCleared(owner);
        new VerifyUniswapV3().check(a);
    }

    /// @dev The treasury and keeper are dedicated accounts: neither zero nor the deployer nor
    ///      each other.
    function _checkConfig(Config memory c, address deployer) internal pure {
        if (c.treasury == address(0)) revert ZeroAddress("TREASURY_ADDRESS");
        if (c.keeper == address(0)) revert ZeroAddress("KEEPER_ADDRESS");
        if (c.treasury == deployer) revert SameAccount("TREASURY_ADDRESS is the deployer");
        if (c.keeper == deployer) revert SameAccount("KEEPER_ADDRESS is the deployer");
        if (c.keeper == c.treasury) revert SameAccount("KEEPER_ADDRESS is the treasury");
        if (c.keeperFundingWei == 0) revert NoKeeperFunding();
    }
}
