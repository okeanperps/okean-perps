// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {ChainBlock} from "../../script/ChainBlock.sol";
import {RobinhoodDeployments} from "../../script/RobinhoodDeployments.sol";
import {RobinhoodMainnet} from "../../script/RobinhoodMainnet.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {IUniswapV3FactoryAdmin} from "../../script/interfaces/IUniswapV3Deployed.sol";

/// Keys are made at runtime: no fixed key appears anywhere.
abstract contract DeployRobinhoodBase is Test {
    DeployRobinhood internal script;
    uint256 internal deployerKey;
    address internal deployer;
    address internal treasury;

    function setUp() public virtual {
        script = new DeployRobinhood();
        deployerKey = vm.randomUint(1, SECP256K1_ORDER - 1);
        deployer = vm.addr(deployerKey);
        treasury = vm.addr(vm.randomUint(1, SECP256K1_ORDER - 1));
        vm.deal(deployer, 100 ether);
    }

    function _config() internal view returns (DeployRobinhood.Config memory) {
        return DeployRobinhood.Config({deployerKey: deployerKey, treasury: treasury});
    }
}

/// The checks that need no chain state: they run in every test run.
contract DeployRobinhoodTest is DeployRobinhoodBase {
    function test_RefusesElysium() public {
        uint64[2] memory elysium = [uint64(99_801), 99_901];
        for (uint256 i; i < 2; ++i) {
            vm.chainId(elysium[i]);
            vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.WrongChain.selector, elysium[i]));
            script.deploy(_config());
        }
    }

    function testFuzz_RefusesEveryOtherChain(uint64 chainId) public {
        vm.assume(chainId != 4663);
        vm.chainId(chainId);
        vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.WrongChain.selector, chainId));
        script.deploy(_config());
    }

    function test_RefusesBadTreasury() public {
        vm.chainId(4663);
        DeployRobinhood.Config memory c = _config();
        c.treasury = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRobinhood.ZeroAddress.selector, "ROBINHOOD_TREASURY_ADDRESS"
            )
        );
        script.deploy(c);

        c.treasury = deployer;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRobinhood.SameAccount.selector, "ROBINHOOD_TREASURY_ADDRESS is the deployer"
            )
        );
        script.deploy(c);
    }

    /// run() reads the Robinhood Chain settings from the environment and refuses a sender
    /// other than the deployer, before deploying or writing anything.
    function test_RunRefusesOtherSender() public {
        vm.setEnv("ROBINHOOD_DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(deployerKey)));
        vm.setEnv("ROBINHOOD_TREASURY_ADDRESS", vm.toString(treasury));
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRobinhood.SenderNotDeployer.selector, deployer, address(this)
            )
        );
        script.run();
    }

    /// The JSON has the Elysium mainnet file's layout, chain 4663, and reads back to the same
    /// addresses.
    function test_JsonSchema() public {
        RobinhoodDeployments.Addresses memory a = RobinhoodDeployments.Addresses({
            deployBlock: 130_000_000,
            marketFactory: vm.randomAddress(),
            marketDeployer: vm.randomAddress(),
            uniswapV3Factory: RobinhoodMainnet.UNISWAP_V3_FACTORY
        });
        RobinhoodJsonWriter w = new RobinhoodJsonWriter();
        string memory json = w.write(a);

        string[] memory top = vm.parseJsonKeys(json, ".");
        assertEq(top.length, 4);
        string[] memory contracts = vm.parseJsonKeys(json, ".contracts");
        assertEq(contracts.length, 2);
        string[] memory externals = vm.parseJsonKeys(json, ".external");
        assertEq(externals.length, 1);
        assertEq(externals[0], "UniswapV3Factory");
        assertEq(vm.parseJsonUint(json, ".chainId"), 4663);
        assertEq(vm.parseJsonUint(json, ".deployBlock"), 130_000_000);
        assertEq(vm.parseJsonAddress(json, ".contracts.MarketFactory"), a.marketFactory);
        assertEq(vm.parseJsonAddress(json, ".contracts.MarketDeployer"), a.marketDeployer);
        assertEq(
            vm.parseJsonAddress(json, ".external.UniswapV3Factory"),
            RobinhoodMainnet.UNISWAP_V3_FACTORY
        );

        RobinhoodDeployments.Addresses memory back = w.read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));

        json = vm.replace(json, "\"chainId\":4663", "\"chainId\":99901");
        vm.expectRevert(
            abi.encodeWithSelector(RobinhoodDeployments.WrongChainInFile.selector, 99_901)
        );
        w.read(json);
    }
}

/// Against a fork of Robinhood Chain mainnet:
/// forge test --fork-url <Robinhood Chain RPC> --match-path <this>. Skipped on any other chain.
contract DeployRobinhoodForkTest is DeployRobinhoodBase {
    /// WETH/USDG 0.05% on the official factory, a live pool with tick spacing 10.
    uint24 internal constant WETH_USDG_FEE = 500;

    modifier onRobinhoodFork() {
        if (block.chainid != 4663) vm.skip(true);
        _;
    }

    /// The official factory runs the unmodified v3 factory code, and USDG has 6 decimals.
    function test_Fork_ExternalContractsCheckOut() public onRobinhoodFork {
        assertTrue(UniswapV3Artifacts.isOfficialFactory(RobinhoodMainnet.UNISWAP_V3_FACTORY));
        IERC20Metadata usdg = IERC20Metadata(RobinhoodMainnet.USDG);
        assertEq(usdg.decimals(), 6);
        assertEq(usdg.symbol(), "USDG");
        script.checkExternal();
    }

    /// The market deployer and factory deploy from the deployer, wired to the official factory,
    /// USDG and the treasury, and nothing else is deployed.
    function test_Fork_Deploys() public onRobinhoodFork {
        uint64 nonceBefore = vm.getNonce(deployer);
        address dexOwner = IUniswapV3FactoryAdmin(RobinhoodMainnet.UNISWAP_V3_FACTORY).owner();

        RobinhoodDeployments.Addresses memory a = script.deploy(_config());

        // Robinhood Chain's own block number, far above block.number, the parent chain's.
        assertEq(a.deployBlock, ChainBlock.number());
        assertGt(a.deployBlock, block.number);
        assertEq(a.uniswapV3Factory, RobinhoodMainnet.UNISWAP_V3_FACTORY);
        assertEq(a.marketDeployer, vm.computeCreateAddress(deployer, nonceBefore));
        assertEq(a.marketFactory, vm.computeCreateAddress(deployer, nonceBefore + 1));
        assertEq(vm.getNonce(deployer), nonceBefore + 2);

        MarketFactory f = MarketFactory(a.marketFactory);
        assertEq(MarketDeployer(a.marketDeployer).factory(), a.marketFactory);
        assertEq(address(f.marketDeployer()), a.marketDeployer);
        assertEq(address(f.usdc()), RobinhoodMainnet.USDG);
        assertEq(f.dexFactory(), RobinhoodMainnet.UNISWAP_V3_FACTORY);
        assertEq(f.treasury(), treasury);
        // The official factory is only read, never changed.
        assertEq(IUniswapV3FactoryAdmin(RobinhoodMainnet.UNISWAP_V3_FACTORY).owner(), dexOwner);
    }

    /// The deployed factory accepts a real USDG pool on the official factory.
    function test_Fork_RegistersLiveUsdgPool() public onRobinhoodFork {
        RobinhoodDeployments.Addresses memory a = script.deploy(_config());
        address pool = IUniswapV3FactoryAdmin(RobinhoodMainnet.UNISWAP_V3_FACTORY)
            .getPool(RobinhoodMainnet.WETH, RobinhoodMainnet.USDG, WETH_USDG_FEE);
        assertTrue(pool != address(0));

        MarketFactory(a.marketFactory).registerPool(pool, 120);
        IMarketFactory.Registration memory reg = MarketFactory(a.marketFactory).registration(pool);
        assertEq(reg.token, RobinhoodMainnet.WETH);
        assertEq(reg.registeredAt, block.timestamp);
    }

    /// Different code at the factory address stops the deploy before anything is sent.
    function test_Fork_LookAlikeFactoryRefused() public onRobinhoodFork {
        vm.etch(RobinhoodMainnet.UNISWAP_V3_FACTORY, address(script).code);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRobinhood.NotOfficialFactory.selector, RobinhoodMainnet.UNISWAP_V3_FACTORY
            )
        );
        script.deploy(_config());
    }

    /// A stablecoin with other decimals or another symbol stops the deploy.
    function test_Fork_WrongStablecoinRefused() public onRobinhoodFork {
        bytes memory refused = abi.encodeWithSelector(
            DeployRobinhood.NotOfficialStablecoin.selector, RobinhoodMainnet.USDG
        );

        vm.mockCall(
            RobinhoodMainnet.USDG,
            abi.encodeCall(IERC20Metadata.decimals, ()),
            abi.encode(uint8(18))
        );
        vm.expectRevert(refused);
        script.deploy(_config());
        vm.clearMockedCalls();

        vm.mockCall(
            RobinhoodMainnet.USDG, abi.encodeCall(IERC20Metadata.symbol, ()), abi.encode("USDC")
        );
        vm.expectRevert(refused);
        script.deploy(_config());
    }
}

contract RobinhoodJsonWriter {
    function write(RobinhoodDeployments.Addresses memory a) external returns (string memory) {
        return RobinhoodDeployments.toJson(a);
    }

    function read(string memory json)
        external
        pure
        returns (RobinhoodDeployments.Addresses memory)
    {
        return RobinhoodDeployments.fromJson(json);
    }
}
