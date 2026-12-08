// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {QuantumAccount} from "../../src/quantum/QuantumAccount.sol";
import {QuantumAccountFactory} from "../../src/quantum/QuantumAccountFactory.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockDexFactory} from "../mocks/MockDexFactory.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";
import {OqaSigner} from "./OqaSigner.sol";

/// @notice Two live markets from a real MarketFactory, an account factory bound to it, and one
///         quantum account whose tree has real keys at leaves 0 to 15 and 1023.
abstract contract QuantumBase is Test {
    uint24 internal constant FEE = 3000;
    int24 internal constant ONE_USDC_TICK = -276_324;
    uint128 internal constant DEEP = 2e20;
    uint256 internal constant CAP = 10_000e6;
    uint256 internal constant REAL_LEAVES = 16;
    /// Gas signed for each call unless a test says otherwise.
    uint256 internal constant GAS = 200_000;

    TestUSDC internal usdc;
    MarketFactory internal factory;
    PerpMarket[2] internal markets;
    MockLaunchPool[3] internal pools;
    QuantumAccountFactory internal qFactory;
    QuantumAccount internal account;
    OqaSigner internal signer;

    address internal owner = makeAddr("factory owner");
    address internal treasury = makeAddr("treasury");
    address internal everydayKey = makeAddr("everyday key");
    address internal stranger = makeAddr("stranger");
    address internal backer = makeAddr("backer");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        MockDexFactory dex = new MockDexFactory();
        vm.startPrank(owner);
        address predicted = vm.computeCreateAddress(owner, vm.getNonce(owner) + 1);
        MarketDeployer deployer = new MarketDeployer(predicted);
        factory = new MarketFactory(IERC20(address(usdc)), treasury, address(dex), deployer);
        vm.stopPrank();
        for (uint256 i; i < 3; ++i) {
            MockERC20Decimals t = new MockERC20Decimals("T", "T", 18);
            pools[i] = new MockLaunchPool(
                address(t), address(usdc), address(dex), FEE, ONE_USDC_TICK, DEEP
            );
            dex.setPool(address(t), address(usdc), FEE, address(pools[i]));
        }
        factory.registerPool(address(pools[0]), 0);
        factory.registerPool(address(pools[1]), 0);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        for (uint256 k; k < 2; ++k) {
            MarketTiers.Tier tier = MarketTiers.Tier(k);
            address creator = makeAddr(string.concat("creator ", vm.toString(k)));
            uint256 stake = MarketTiers.params(tier).minCreatorStake;
            deal(address(usdc), creator, stake);
            vm.startPrank(creator);
            usdc.approve(address(factory), stake);
            (address m,) = factory.createMarket(address(pools[k]), tier, stake);
            vm.stopPrank();
            markets[k] = PerpMarket(m);
            deal(address(usdc), backer, 400_000e6);
            vm.startPrank(backer);
            usdc.approve(m, 200_000e6);
            markets[k].depositLiquidity(200_000e6);
            vm.stopPrank();
        }

        qFactory = new QuantumAccountFactory(factory);
        signer = newSigner("seed");
        account = QuantumAccount(
            payable(qFactory.createAccount(everydayKey, signer.pubSeed(), signer.root(), CAP))
        );
        deal(address(usdc), address(account), 100_000e6);
        vm.deal(address(account), 10 ether);
        allowMarkets(account);
    }

    /// Allows both markets, as execute would, without spending leaves.
    function allowMarkets(QuantumAccount a) internal {
        vm.startPrank(address(a));
        a.allowMarket(address(markets[0]));
        a.allowMarket(address(markets[1]));
        vm.stopPrank();
    }

    function newSigner(string memory name) internal returns (OqaSigner) {
        uint256[] memory real = new uint256[](REAL_LEAVES + 1);
        for (uint256 i; i < REAL_LEAVES; ++i) {
            real[i] = i;
        }
        real[REAL_LEAVES] = 1023;
        return new OqaSigner(
            keccak256(abi.encode(name, "secret")), keccak256(abi.encode(name, "public")), real
        );
    }

    /// A signature for the call at the account's next leaf, with the default gas.
    function signed(OqaSigner s, address target, uint256 value, bytes memory data)
        internal
        view
        returns (bytes memory)
    {
        return signedWith(s, target, value, GAS, data);
    }

    /// A signature for the call at the account's next leaf, with `gas`.
    function signedWith(OqaSigner s, address target, uint256 value, uint256 gas, bytes memory data)
        internal
        view
        returns (bytes memory)
    {
        uint256 leaf = account.nextLeaf();
        return s.sign(leaf, account.digest(leaf, target, value, gas, data));
    }

    function exec(address target, uint256 value, bytes memory data)
        internal
        returns (bool ok, bytes memory result)
    {
        bytes memory pqSig = signed(signer, target, value, data);
        vm.prank(stranger);
        return account.execute(target, value, data, GAS, pqSig);
    }

    function everyday(address target, bytes memory data) internal returns (bytes memory) {
        vm.prank(everydayKey);
        return account.everyday(target, data);
    }

    /// Moves the account's next leaf to `leaf` (storage: key, then the uint32 next leaf).
    function setNextLeaf(uint256 leaf) internal {
        uint256 slot0 = uint256(vm.load(address(account), bytes32(0)));
        slot0 = (slot0 & ~(uint256(type(uint32).max) << 160)) | (leaf << 160);
        vm.store(address(account), bytes32(0), bytes32(slot0));
        assertEq(account.nextLeaf(), leaf);
    }

    /// Keeps both markets' prices live.
    function updatePrices() internal {
        PoolTwapAdapter(address(markets[0].adapter())).update();
        PoolTwapAdapter(address(markets[1].adapter())).update();
    }
}
