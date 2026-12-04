// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {DeployMainnet} from "../../script/DeployMainnet.s.sol";
import {ElysiumMainnet} from "../../script/ElysiumMainnet.sol";
import {MainnetDeployments} from "../../script/MainnetDeployments.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {IBridgedToken} from "../../script/interfaces/IBridgedToken.sol";
import {IUniswapV3FactoryAdmin} from "../../script/interfaces/IUniswapV3Deployed.sol";

/// Keys are made at runtime: no fixed key appears anywhere.
abstract contract DeployMainnetBase is Test {
    DeployMainnet internal script;
    uint256 internal deployerKey;
    address internal deployer;
    address internal treasury;

    function setUp() public virtual {
        script = new DeployMainnet();
        deployerKey = vm.randomUint(1, SECP256K1_ORDER - 1);
        deployer = vm.addr(deployerKey);
        treasury = vm.addr(vm.randomUint(1, SECP256K1_ORDER - 1));
        vm.deal(deployer, 100 ether);
    }

    function _config() internal view returns (DeployMainnet.Config memory) {
        return DeployMainnet.Config({deployerKey: deployerKey, treasury: treasury});
    }
}

/// The checks that need no chain state: they run in every test run.
contract DeployMainnetTest is DeployMainnetBase {
    function test_RefusesElysiumTestnet() public {
        vm.chainId(99_801);
        vm.expectRevert(abi.encodeWithSelector(DeployMainnet.WrongChain.selector, 99_801));
        script.deploy(_config());
    }

    function testFuzz_RefusesEveryOtherChain(uint64 chainId) public {
        vm.assume(chainId != 99_901);
        vm.chainId(chainId);
        vm.expectRevert(abi.encodeWithSelector(DeployMainnet.WrongChain.selector, chainId));
        script.deploy(_config());
    }

    function test_RefusesBadTreasury() public {
        vm.chainId(99_901);
        DeployMainnet.Config memory c = _config();
        c.treasury = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(DeployMainnet.ZeroAddress.selector, "MAINNET_TREASURY_ADDRESS")
        );
        script.deploy(c);

        c.treasury = deployer;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployMainnet.SameAccount.selector, "MAINNET_TREASURY_ADDRESS is the deployer"
            )
        );
        script.deploy(c);
    }

    /// run() reads the mainnet settings from the environment and refuses a sender other than
    /// the deployer, before deploying or writing anything.
    function test_RunRefusesOtherSender() public {
        vm.setEnv("MAINNET_DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(deployerKey)));
        vm.setEnv("MAINNET_TREASURY_ADDRESS", vm.toString(treasury));
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployMainnet.SenderNotDeployer.selector, deployer, address(this)
            )
        );
        script.run();
    }

    /// The JSON has the testnet file's layout with only mainnet's contracts, chain 99901, and
    /// reads back to the same addresses.
    function test_JsonSchema() public {
        MainnetDeployments.Addresses memory a = MainnetDeployments.Addresses({
            deployBlock: 16_600_000,
            marketFactory: vm.randomAddress(),
            marketDeployer: vm.randomAddress(),
            uniswapV3Factory: ElysiumMainnet.UNISWAP_V3_FACTORY
        });
        MainnetJsonWriter w = new MainnetJsonWriter();
        string memory json = w.write(a);

        string[] memory top = vm.parseJsonKeys(json, ".");
        assertEq(top.length, 4);
        string[] memory contracts = vm.parseJsonKeys(json, ".contracts");
        assertEq(contracts.length, 2);
        string[] memory externals = vm.parseJsonKeys(json, ".external");
        assertEq(externals.length, 1);
        assertEq(externals[0], "UniswapV3Factory");
        assertEq(vm.parseJsonUint(json, ".chainId"), 99_901);
        assertEq(vm.parseJsonUint(json, ".deployBlock"), 16_600_000);
        assertEq(vm.parseJsonAddress(json, ".contracts.MarketFactory"), a.marketFactory);
        assertEq(vm.parseJsonAddress(json, ".contracts.MarketDeployer"), a.marketDeployer);
        assertEq(
            vm.parseJsonAddress(json, ".external.UniswapV3Factory"),
            ElysiumMainnet.UNISWAP_V3_FACTORY
        );

        MainnetDeployments.Addresses memory back = w.read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));

        json = vm.replace(json, "99901", "99801");
        vm.expectRevert(
            abi.encodeWithSelector(MainnetDeployments.WrongChainInFile.selector, 99_801)
        );
        w.read(json);
    }
}

/// Against a fork of Elysium mainnet: forge test --fork-url <mainnet RPC> --match-path <this>.
/// Skipped on any other chain.
contract DeployMainnetForkTest is DeployMainnetBase {
    /// WHYPE/USDC 0.05% on the official factory, a live pool with tick spacing 10.
    address internal constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    uint24 internal constant WHYPE_USDC_FEE = 500;

    modifier onMainnetFork() {
        if (block.chainid != 99_901) vm.skip(true);
        _;
    }

    /// The official factory runs the unmodified v3 factory code, and USDC is the gateway's
    /// 6-decimal representation of USDC on HyperEVM.
    function test_Fork_ExternalContractsCheckOut() public onMainnetFork {
        assertTrue(UniswapV3Artifacts.isOfficialFactory(ElysiumMainnet.UNISWAP_V3_FACTORY));
        IBridgedToken usdc = IBridgedToken(ElysiumMainnet.USDC);
        assertEq(usdc.decimals(), 6);
        assertEq(usdc.l2Gateway(), ElysiumMainnet.ERC20_GATEWAY);
        assertEq(usdc.l1Address(), ElysiumMainnet.HYPEREVM_USDC);
        script.checkExternal();
    }

    /// The market deployer and factory deploy from the deployer, wired to the official factory,
    /// USDC and the treasury, and nothing else is deployed.
    function test_Fork_Deploys() public onMainnetFork {
        uint64 nonceBefore = vm.getNonce(deployer);
        address dexOwner = IUniswapV3FactoryAdmin(ElysiumMainnet.UNISWAP_V3_FACTORY).owner();

        MainnetDeployments.Addresses memory a = script.deploy(_config());

        assertEq(a.deployBlock, block.number);
        assertEq(a.uniswapV3Factory, ElysiumMainnet.UNISWAP_V3_FACTORY);
        assertEq(a.marketDeployer, vm.computeCreateAddress(deployer, nonceBefore));
        assertEq(a.marketFactory, vm.computeCreateAddress(deployer, nonceBefore + 1));
        assertEq(vm.getNonce(deployer), nonceBefore + 2);

        MarketFactory f = MarketFactory(a.marketFactory);
        assertEq(MarketDeployer(a.marketDeployer).factory(), a.marketFactory);
        assertEq(address(f.marketDeployer()), a.marketDeployer);
        assertEq(address(f.usdc()), ElysiumMainnet.USDC);
        assertEq(f.dexFactory(), ElysiumMainnet.UNISWAP_V3_FACTORY);
        assertEq(f.treasury(), treasury);
        // The official factory is only read, never changed.
        assertEq(IUniswapV3FactoryAdmin(ElysiumMainnet.UNISWAP_V3_FACTORY).owner(), dexOwner);
    }

    /// The deployed factory accepts a real USDC pool on the official factory.
    function test_Fork_RegistersLiveUsdcPool() public onMainnetFork {
        MainnetDeployments.Addresses memory a = script.deploy(_config());
        address pool = IUniswapV3FactoryAdmin(ElysiumMainnet.UNISWAP_V3_FACTORY)
            .getPool(WHYPE, ElysiumMainnet.USDC, WHYPE_USDC_FEE);
        assertTrue(pool != address(0));

        MarketFactory(a.marketFactory).registerPool(pool, 120);
        IMarketFactory.Registration memory reg = MarketFactory(a.marketFactory).registration(pool);
        assertEq(reg.token, WHYPE);
        assertEq(reg.registeredAt, block.timestamp);
    }

    /// Different code at the factory address stops the deploy before anything is sent.
    function test_Fork_LookAlikeFactoryRefused() public onMainnetFork {
        vm.etch(ElysiumMainnet.UNISWAP_V3_FACTORY, address(script).code);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployMainnet.NotOfficialFactory.selector, ElysiumMainnet.UNISWAP_V3_FACTORY
            )
        );
        script.deploy(_config());
    }

    /// USDC that is not the gateway's representation of USDC on HyperEVM, or has other
    /// decimals, stops the deploy.
    function test_Fork_LookAlikeUsdcRefused() public onMainnetFork {
        bytes memory refused =
            abi.encodeWithSelector(DeployMainnet.NotCanonicalUsdc.selector, ElysiumMainnet.USDC);

        vm.mockCall(
            ElysiumMainnet.USDC,
            abi.encodeCall(IBridgedToken.l1Address, ()),
            abi.encode(vm.randomAddress())
        );
        vm.expectRevert(refused);
        script.deploy(_config());
        vm.clearMockedCalls();

        vm.mockCall(
            ElysiumMainnet.USDC,
            abi.encodeCall(IBridgedToken.l2Gateway, ()),
            abi.encode(vm.randomAddress())
        );
        vm.expectRevert(refused);
        script.deploy(_config());
        vm.clearMockedCalls();

        vm.mockCall(
            ElysiumMainnet.USDC, abi.encodeCall(IBridgedToken.decimals, ()), abi.encode(uint8(18))
        );
        vm.expectRevert(refused);
        script.deploy(_config());
    }
}

contract MainnetJsonWriter {
    function write(MainnetDeployments.Addresses memory a) external returns (string memory) {
        return MainnetDeployments.toJson(a);
    }

    function read(string memory json) external pure returns (MainnetDeployments.Addresses memory) {
        return MainnetDeployments.fromJson(json);
    }
}
