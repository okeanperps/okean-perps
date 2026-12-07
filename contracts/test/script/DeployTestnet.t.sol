// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {TestUSDG} from "../../src/test-tokens/TestUSDG.sol";
import {TestTokenLauncher} from "../../src/test-tokens/TestTokenLauncher.sol";
import {DeployTestnet} from "../../script/DeployTestnet.s.sol";
import {Deployments} from "../../script/Deployments.sol";
import {SeedDemoMarkets} from "../../script/SeedDemoMarkets.s.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {VerifyUniswapV3} from "../../script/VerifyUniswapV3.s.sol";
import {IUniswapV3FactoryAdmin} from "../../script/interfaces/IUniswapV3Deployed.sol";
import {MockDexFactory} from "../mocks/MockDexFactory.sol";
import {IRobinhoodSystem} from "../../script/ChainBlock.sol";

/// Keys are made at runtime: no fixed key appears anywhere.
abstract contract DeployTestBase is Test {
    DeployTestnet internal script;
    uint256 internal deployerKey;
    address internal deployer;
    address internal treasury;
    address internal keeper;
    uint256 internal constant FUNDING = 5 ether;

    /// The testnet the suite runs on.
    function _chainId() internal pure virtual returns (uint256) {
        return 99_801;
    }

    /// The chain's own block number in the suite. On Robinhood Chain testnet it differs from
    /// block.number, which there is the parent chain's.
    uint256 internal constant ROBINHOOD_BLOCK = 162_000_000;

    function setUp() public virtual {
        vm.chainId(_chainId());
        vm.warp(1_800_000_000);
        vm.roll(5000);
        vm.mockCall(
            address(100),
            abi.encodeCall(IRobinhoodSystem.arbBlockNumber, ()),
            abi.encode(ROBINHOOD_BLOCK)
        );
        script = new DeployTestnet();
        deployerKey = vm.randomUint(1, SECP256K1_ORDER - 1);
        deployer = vm.addr(deployerKey);
        treasury = vm.addr(vm.randomUint(1, SECP256K1_ORDER - 1));
        keeper = vm.addr(vm.randomUint(1, SECP256K1_ORDER - 1));
        vm.deal(deployer, 100 ether);
    }

    function _config() internal view returns (DeployTestnet.Config memory) {
        return DeployTestnet.Config({
            deployerKey: deployerKey, treasury: treasury, keeper: keeper, keeperFundingWei: FUNDING
        });
    }
}

contract DeployTestnetTest is DeployTestBase {
    /// Everything deploys, wired together, from the deployer; the official contracts check
    /// out against their packages; the keeper is funded and the treasury set.
    function test_DeploysAndChecks() public {
        uint256 keeperBefore = keeper.balance;
        Deployments.Addresses memory a = script.deploy(_config());

        assertEq(a.deployBlock, 5000);
        assertTrue(UniswapV3Artifacts.isOfficialFactory(a.uniswapV3Factory));
        assertTrue(
            UniswapV3Artifacts.isOfficialRouter(
                a.uniswapV3SwapRouter, a.uniswapV3Factory, a.wrappedHype
            )
        );
        assertTrue(UniswapV3Artifacts.isOfficialWeth9(a.wrappedHype));
        assertEq(IUniswapV3FactoryAdmin(a.uniswapV3Factory).owner(), address(0));

        MarketFactory f = MarketFactory(a.marketFactory);
        assertEq(MarketDeployer(a.marketDeployer).factory(), a.marketFactory);
        assertEq(address(f.marketDeployer()), a.marketDeployer);
        assertEq(f.dexFactory(), a.uniswapV3Factory);
        assertEq(address(f.usdc()), a.testUsdc);
        assertEq(f.treasury(), treasury);
        assertEq(address(TestTokenLauncher(a.testTokenLauncher).marketFactory()), a.marketFactory);

        assertEq(keeper.balance - keeperBefore, FUNDING);
        assertEq(IERC20(a.testUsdc).balanceOf(deployer), TestUSDC(a.testUsdc).DEPLOYER_SEED());
        assertEq(IERC20(a.testUsdc).totalSupply(), TestUSDC(a.testUsdc).DEPLOYER_SEED());
    }

    /// The JSON has exactly the shared schema's keys, the deployed addresses and chain 99801,
    /// and reads back to the same addresses.
    function test_JsonSchema() public {
        Deployments.Addresses memory a = script.deploy(_config());
        string memory json = new JsonWriter().write(a);

        string[] memory top = vm.parseJsonKeys(json, ".");
        _assertKeys(top, ["chainId", "contracts", "deployBlock", "external"]);
        string[] memory contracts = vm.parseJsonKeys(json, ".contracts");
        _assertKeys(contracts, ["MarketDeployer", "MarketFactory", "TestTokenLauncher", "TestUSDC"]);
        string[] memory externals = vm.parseJsonKeys(json, ".external");
        assertEq(externals.length, 3);
        assertEq(vm.parseJsonUint(json, ".chainId"), 99_801);
        assertEq(vm.parseJsonAddress(json, ".external.UniswapV3Factory"), a.uniswapV3Factory);
        assertEq(vm.parseJsonAddress(json, ".external.UniswapV3SwapRouter"), a.uniswapV3SwapRouter);
        assertEq(vm.parseJsonAddress(json, ".external.WrappedHYPE"), a.wrappedHype);

        Deployments.Addresses memory back = new JsonWriter().read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));
    }

    function _assertKeys(string[] memory keys, string[4] memory expected) internal pure {
        assertEq(keys.length, 4);
        for (uint256 i; i < 4; ++i) {
            bool found;
            for (uint256 j; j < 4 && !found; ++j) {
                found = keccak256(bytes(keys[i])) == keccak256(bytes(expected[j]));
            }
            assertTrue(found, keys[i]);
        }
    }

    function test_RefusesElysiumMainnet() public {
        vm.chainId(99_901);
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.WrongChain.selector, 99_901));
        script.deploy(_config());
    }

    function testFuzz_RefusesEveryOtherChain(uint64 chainId) public {
        vm.assume(chainId != 99_801 && chainId != 46_630);
        vm.chainId(chainId);
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.WrongChain.selector, chainId));
        script.deploy(_config());
    }

    function test_RefusesBadAccounts() public {
        DeployTestnet.Config memory c = _config();
        c.treasury = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(DeployTestnet.ZeroAddress.selector, "TREASURY_ADDRESS")
        );
        script.deploy(c);

        c = _config();
        c.keeper = address(0);
        vm.expectRevert(
            abi.encodeWithSelector(DeployTestnet.ZeroAddress.selector, "KEEPER_ADDRESS")
        );
        script.deploy(c);

        c = _config();
        c.treasury = deployer;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployTestnet.SameAccount.selector, "TREASURY_ADDRESS is the deployer"
            )
        );
        script.deploy(c);

        c = _config();
        c.keeper = deployer;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployTestnet.SameAccount.selector, "KEEPER_ADDRESS is the deployer"
            )
        );
        script.deploy(c);

        c = _config();
        c.keeper = treasury;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployTestnet.SameAccount.selector, "KEEPER_ADDRESS is the treasury"
            )
        );
        script.deploy(c);

        c = _config();
        c.keeperFundingWei = 0;
        vm.expectRevert(DeployTestnet.NoKeeperFunding.selector);
        script.deploy(c);
    }

    /// run() reads its settings from the environment and refuses a sender other than the
    /// deployer, before deploying or writing anything.
    function test_RunRefusesOtherSender() public {
        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(deployerKey)));
        vm.setEnv("TREASURY_ADDRESS", vm.toString(treasury));
        vm.setEnv("KEEPER_ADDRESS", vm.toString(keeper));
        vm.setEnv("KEEPER_FUNDING_WEI", vm.toString(FUNDING));
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployTestnet.SenderNotDeployer.selector, deployer, address(this)
            )
        );
        script.run();
    }

    function test_FileForAnotherChainIsRefused() public {
        Deployments.Addresses memory a = script.deploy(_config());
        JsonWriter w = new JsonWriter();
        string memory json = w.write(a);
        json = vm.replace(json, "99801", "99901");
        vm.expectRevert(abi.encodeWithSelector(Deployments.WrongChainInFile.selector, 99_901));
        w.read(json);
    }
}

/// The verify script fails on anything but the official contracts, as deployed.
contract VerifyUniswapV3Test is DeployTestBase {
    VerifyUniswapV3 internal verify;
    Deployments.Addresses internal a;

    function setUp() public override {
        super.setUp();
        a = script.deploy(_config());
        verify = new VerifyUniswapV3();
    }

    function test_PassesOnTheDeployment() public view {
        verify.check(a);
    }

    function test_FailsOnAFactoryWithOtherCode() public {
        Deployments.Addresses memory b = a;
        b.uniswapV3Factory = address(new MockDexFactory());
        vm.expectRevert(
            abi.encodeWithSelector(
                VerifyUniswapV3.NotOfficial.selector, "UniswapV3Factory", b.uniswapV3Factory
            )
        );
        verify.check(b);
    }

    function test_FailsOnAFactoryWithAnOwner() public {
        Deployments.Addresses memory b = a;
        b.uniswapV3Factory = UniswapV3Artifacts.deployFactory();
        b.uniswapV3SwapRouter = UniswapV3Artifacts.deployRouter(b.uniswapV3Factory, a.wrappedHype);
        vm.expectRevert(
            abi.encodeWithSelector(VerifyUniswapV3.FactoryHasOwner.selector, address(this))
        );
        verify.check(b);
    }

    /// A router built for another factory or wrapped token is not this deployment's.
    function test_FailsOnARouterBuiltForSomethingElse() public {
        Deployments.Addresses memory b = a;
        b.uniswapV3SwapRouter =
            UniswapV3Artifacts.deployRouter(a.uniswapV3Factory, UniswapV3Artifacts.deployWeth9());
        vm.expectRevert(
            abi.encodeWithSelector(
                VerifyUniswapV3.NotOfficial.selector, "UniswapV3SwapRouter", b.uniswapV3SwapRouter
            )
        );
        verify.check(b);
    }

    function test_FailsOnOtherWrappedHype() public {
        Deployments.Addresses memory b = a;
        b.wrappedHype = a.testUsdc;
        vm.expectRevert(
            abi.encodeWithSelector(VerifyUniswapV3.NotOfficial.selector, "WrappedHYPE", a.testUsdc)
        );
        verify.check(b);
    }

    function test_FailsOnWrongWiring() public {
        Deployments.Addresses memory b = a;
        b.testUsdc = address(new TestUSDC());
        vm.expectRevert(
            abi.encodeWithSelector(VerifyUniswapV3.WrongWiring.selector, "MarketFactory.usdc")
        );
        verify.check(b);
    }

    /// The runtime check accepts constructor values only where the package's code has an
    /// empty word, and only as often as the package uses them.
    function testFuzz_RuntimeCheckRejectsAnyOtherByte(uint256 at, uint8 flip) public view {
        bytes memory live = a.uniswapV3Factory.code;
        bytes memory artifact = vm.parseBytes(
            vm.parseJsonString(
                vm.readFile(
                    string.concat(vm.projectRoot(), "/", UniswapV3Artifacts.FACTORY_ARTIFACT)
                ),
                ".deployedBytecode"
            )
        );
        bytes32[] memory values = new bytes32[](1);
        values[0] = bytes32(uint256(uint160(a.uniswapV3Factory)));
        uint256[] memory counts = new uint256[](1);
        counts[0] = UniswapV3Artifacts.FACTORY_SELF_REFS;
        assertTrue(UniswapV3Artifacts.matchesRuntime(live, artifact, values, counts));

        at = bound(at, 0, live.length - 1);
        flip = uint8(bound(flip, 1, 255));
        live[at] = bytes1(uint8(live[at]) ^ flip);
        assertFalse(UniswapV3Artifacts.matchesRuntime(live, artifact, values, counts));
    }
}

/// The demo seed: three launches from the deployer, then three Guarded markets a day later;
/// both steps can be rerun.
contract SeedDemoMarketsTest is DeployTestBase {
    function test_SeedsThreeDemoMarkets() public {
        Deployments.Addresses memory a = script.deploy(_config());
        SeedDemoMarkets seed = new SeedDemoMarkets();

        assertEq(seed.launchDemos(deployerKey, a), 3);
        assertEq(seed.launchDemos(deployerKey, a), 0);
        TestTokenLauncher l = TestTokenLauncher(a.testTokenLauncher);
        assertEq(l.launchCount(), 3);

        assertEq(seed.createDemoMarkets(deployerKey, a), 0);
        vm.warp(block.timestamp + 1 days);
        assertEq(seed.createDemoMarkets(deployerKey, a), 3);
        assertEq(seed.createDemoMarkets(deployerKey, a), 0);

        MarketFactory f = MarketFactory(a.marketFactory);
        assertEq(f.marketCount(), 3);
        for (uint256 i; i < 3; ++i) {
            assertTrue(f.marketOf(l.launchAt(i).pool) != address(0));
            assertEq(f.info(f.marketAt(i)).creator, deployer);
        }
        // The seed covered all of it.
        assertLe(IERC20(a.testUsdc).balanceOf(deployer), 3 * 1e6);
    }

    function test_RefusesOtherChains() public {
        Deployments.Addresses memory a = script.deploy(_config());
        SeedDemoMarkets seed = new SeedDemoMarkets();
        vm.chainId(99_901);
        vm.expectRevert(abi.encodeWithSelector(SeedDemoMarkets.WrongChain.selector, 99_901));
        seed.launchDemos(deployerKey, a);
    }
}

/// The same deploy on Robinhood Chain testnet: TestUSDG for margin, wrapped ETH, and the
/// chain's own file and keys.
contract DeployRobinhoodTestnetTest is DeployTestBase {
    function _chainId() internal pure override returns (uint256) {
        return 46_630;
    }

    function test_DeploysWithTestUsdg() public {
        uint256 keeperBefore = keeper.balance;
        Deployments.Addresses memory a = script.deploy(_config());

        // The chain's own block number, not the parent chain's.
        assertEq(a.deployBlock, ROBINHOOD_BLOCK);
        TestUSDG usdg = TestUSDG(a.testUsdc);
        assertEq(usdg.symbol(), "tUSDG");
        assertEq(usdg.name(), "Test Global Dollar");
        assertEq(usdg.decimals(), 6);
        assertEq(usdg.balanceOf(deployer), usdg.DEPLOYER_SEED());
        assertEq(usdg.totalSupply(), usdg.DEPLOYER_SEED());
        assertEq(address(MarketFactory(a.marketFactory).usdc()), a.testUsdc);
        assertEq(MarketFactory(a.marketFactory).treasury(), treasury);
        assertTrue(UniswapV3Artifacts.isOfficialWeth9(a.wrappedHype));
        assertEq(keeper.balance - keeperBefore, FUNDING);
        new VerifyUniswapV3().check(a);
    }

    /// The JSON has chain 46630, TestUSDG and WrappedETH, and reads back to the same addresses.
    function test_JsonSchema() public {
        Deployments.Addresses memory a = script.deploy(_config());
        JsonWriter w = new JsonWriter();
        string memory json = w.write(a);

        assertEq(vm.parseJsonUint(json, ".chainId"), 46_630);
        assertEq(vm.parseJsonKeys(json, ".contracts").length, 4);
        assertEq(vm.parseJsonKeys(json, ".external").length, 3);
        assertEq(vm.parseJsonAddress(json, ".contracts.TestUSDG"), a.testUsdc);
        assertEq(vm.parseJsonAddress(json, ".contracts.TestTokenLauncher"), a.testTokenLauncher);
        assertEq(vm.parseJsonAddress(json, ".external.WrappedETH"), a.wrappedHype);
        assertFalse(vm.keyExistsJson(json, ".contracts.TestUSDC"));
        assertFalse(vm.keyExistsJson(json, ".external.WrappedHYPE"));

        Deployments.Addresses memory back = w.read(json);
        assertEq(keccak256(abi.encode(back)), keccak256(abi.encode(a)));
    }

    /// An Elysium testnet file is never read on Robinhood Chain testnet.
    function test_ElysiumFileIsRefused() public {
        Deployments.Addresses memory a = script.deploy(_config());
        JsonWriter w = new JsonWriter();
        string memory json = vm.replace(w.write(a), "46630", "99801");
        vm.expectRevert(abi.encodeWithSelector(Deployments.WrongChainInFile.selector, 99_801));
        w.read(json);
    }

    function test_RefusesRobinhoodMainnet() public {
        vm.chainId(4663);
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.WrongChain.selector, 4663));
        script.deploy(_config());
    }
}

/// Each testnet has its own file; no other chain has one here.
contract DeploymentsFileTest is Test {
    function test_FilePerTestnet() public {
        JsonWriter w = new JsonWriter();
        assertEq(w.file(99_801), "../deployments/99801.json");
        assertEq(w.file(46_630), "../deployments/46630.json");
    }

    function testFuzz_NoFileForOtherChains(uint256 chainId) public {
        vm.assume(chainId != 99_801 && chainId != 46_630);
        JsonWriter w = new JsonWriter();
        vm.expectRevert(abi.encodeWithSelector(Deployments.NotATestnet.selector, chainId));
        w.file(chainId);
    }
}

/// The verify script's checks, on Robinhood Chain testnet.
contract VerifyUniswapV3RobinhoodTest is VerifyUniswapV3Test {
    function _chainId() internal pure override returns (uint256) {
        return 46_630;
    }
}

/// The demo seed, on Robinhood Chain testnet.
contract SeedDemoMarketsRobinhoodTest is SeedDemoMarketsTest {
    function _chainId() internal pure override returns (uint256) {
        return 46_630;
    }
}

/// Wraps the library so tests can expect its reverts.
contract JsonWriter {
    function write(Deployments.Addresses memory a) external returns (string memory) {
        return Deployments.toJson(a);
    }

    function read(string memory json) external view returns (Deployments.Addresses memory) {
        return Deployments.fromJson(json);
    }

    function file(uint256 chainId) external pure returns (string memory) {
        return Deployments.file(chainId);
    }
}
