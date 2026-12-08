// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {IQuantumAccount} from "../../src/quantum/IQuantumAccount.sol";
import {QuantumAccount} from "../../src/quantum/QuantumAccount.sol";
import {QuantumAccountFactory} from "../../src/quantum/QuantumAccountFactory.sol";
import {QuantumSignature} from "../../src/quantum/QuantumSignature.sol";
import {OqaSigner} from "./OqaSigner.sol";
import {QuantumBase} from "./QuantumBase.sol";

/// @notice Answers every call with far more data than execute could copy.
contract ReturnBomb {
    fallback() external {
        assembly {
            return(0, 200000)
        }
    }
}

/// @notice Records the gas a call arrives with.
contract GasProbe {
    uint256 public arrived;

    function probe() external {
        arrived = gasleft();
    }
}

/// @notice Does its work only with at least `need` gas, else burns all it has.
contract NeedyImplementation {
    uint256 public done;

    function work(uint256 need) external {
        if (gasleft() < need) {
            while (true) {}
        }
        ++done;
    }
}

/// @notice A token-like proxy: delegate-calls its implementation and passes its revert on, as
///         proxied stablecoins do. A starved inner call leaves the proxy with gas to spare.
contract DelegatingProxy {
    address public immutable implementation;

    constructor(address implementation_) {
        implementation = implementation_;
    }

    fallback(bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = implementation.delegatecall(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }
}

/// @notice Burns all the gas it is given, unless it is given at least `need`.
contract GasBurner {
    uint256 public done;

    function burn() external pure {
        while (true) {}
    }

    function burnUnless(uint256 need) external {
        if (gasleft() < need) {
            while (true) {}
        }
        ++done;
    }
}

contract QuantumAccountTest is QuantumBase {
    // ------------------------------------------------------------------ factory

    function test_CreateAccountSettings() public view {
        assertEq(account.everydayKey(), everydayKey);
        assertEq(account.pubSeed(), signer.pubSeed());
        assertEq(account.root(), signer.root());
        assertEq(account.dailyCap(), CAP);
        assertEq(account.nextLeaf(), 0);
        assertEq(account.spentToday(), 0);
        assertEq(account.marketFactory(), address(factory));
        assertEq(account.marginToken(), address(usdc));
        assertEq(address(account), qFactory.predictAddress(signer.pubSeed(), signer.root()));
        assertTrue(account.hadRoot(signer.root()));
        assertTrue(account.hadPubSeed(signer.pubSeed()));
    }

    function test_CreateAccountEmitsAndIsIdempotent() public {
        bytes32 r = keccak256("root");
        address predicted = qFactory.predictAddress(bytes32(0), r);
        // The new account records its starting cap, then the factory every setting.
        vm.expectEmit(predicted);
        emit IQuantumAccount.DailyCapChanged(1);
        vm.expectEmit(address(qFactory));
        emit QuantumAccountFactory.AccountCreated(predicted, stranger, bytes32(0), r, 1);
        assertEq(qFactory.createAccount(stranger, bytes32(0), r, 1), predicted);
        // Created again, by anyone: the same account, untouched.
        vm.prank(stranger);
        assertEq(qFactory.createAccount(stranger, bytes32(0), r, 1), predicted);
        assertEq(QuantumAccount(payable(predicted)).dailyCap(), 1);
    }

    /// N1: a tree backs exactly one account. Creating it again with another everyday key or
    /// cap returns the same account, unchanged, and emits nothing.
    function testFuzz_OneTreeOneAccount(address otherKey, uint256 otherCap) public {
        vm.assume(otherKey != everydayKey && otherCap != CAP);
        vm.recordLogs();
        vm.prank(stranger);
        address again = qFactory.createAccount(otherKey, signer.pubSeed(), signer.root(), otherCap);
        assertEq(again, address(account));
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(account.everydayKey(), everydayKey);
        assertEq(account.dailyCap(), CAP);
        assertEq(account.nextLeaf(), 0);
    }

    /// Only the tree decides the address: the public seed and the root each change it.
    function testFuzz_TreeDecidesTheAddress(bytes32 p, bytes32 r, bytes32 q) public view {
        vm.assume(p != q && r != q);
        address a = qFactory.predictAddress(p, r);
        assertTrue(a != qFactory.predictAddress(q, r));
        assertTrue(a != qFactory.predictAddress(p, q));
    }

    /// Whoever creates a user's account first can only choose its everyday key and cap: the
    /// key can use no market until the account allows one through execute.
    function test_FirstCreatorGainsNothing() public {
        OqaSigner userTree = newSigner("user");
        address attacker = makeAddr("attacker");
        QuantumAccount taken = QuantumAccount(
            payable(qFactory.createAccount(attacker, userTree.pubSeed(), userTree.root(), 1e30))
        );
        assertEq(address(taken), qFactory.predictAddress(userTree.pubSeed(), userTree.root()));
        deal(address(usdc), address(taken), 1000e6);
        vm.startPrank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, address(markets[0]))
        );
        taken.everyday(address(usdc), abi.encodeCall(IERC20.approve, (address(markets[0]), 1)));
        vm.stopPrank();
        assertEq(usdc.balanceOf(address(taken)), 1000e6);
    }

    function test_ZeroRootRefused() public {
        vm.expectRevert(IQuantumAccount.ZeroRoot.selector);
        qFactory.createAccount(everydayKey, bytes32("p"), bytes32(0), 1);
    }

    function test_ZeroMarketFactoryRefused() public {
        vm.expectRevert(QuantumAccountFactory.ZeroAddress.selector);
        new QuantumAccountFactory(IMarketFactory(address(0)));
    }

    function test_NobodyCanInitializeAgain() public {
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.NotFactory.selector, stranger));
        vm.prank(stranger);
        account.initialize(stranger, bytes32("p"), bytes32("r"), 1);

        vm.expectRevert(IQuantumAccount.AlreadyInitialized.selector);
        vm.prank(address(qFactory));
        account.initialize(stranger, bytes32("p"), bytes32("r"), 1);

        QuantumAccount impl = qFactory.implementation();
        vm.expectRevert(IQuantumAccount.AlreadyInitialized.selector);
        vm.prank(address(qFactory));
        impl.initialize(stranger, bytes32("p"), bytes32("r"), 1);
    }

    // ------------------------------------------------------------------ execute

    function test_ExecuteSendsTokensAndNativeOut() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1000e6));
        (bool ok,) = exec(address(usdc), 0, data);
        assertTrue(ok);
        assertEq(usdc.balanceOf(stranger), 1000e6);
        assertEq(account.nextLeaf(), 1);

        (ok,) = exec(stranger, 1 ether, "");
        assertTrue(ok);
        assertEq(stranger.balance, 1 ether);
        assertEq(account.nextLeaf(), 2);
    }

    function test_ExecuteEmits() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        vm.expectEmit(address(account));
        emit IQuantumAccount.Executed(0, address(usdc), 0, true);
        account.execute(address(usdc), 0, data, GAS, pqSig);
    }

    function test_ReplayRefused() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1000e6));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        account.execute(address(usdc), 0, data, GAS, pqSig);
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.WrongLeaf.selector, 1, 0));
        account.execute(address(usdc), 0, data, GAS, pqSig);
    }

    function test_FutureLeafRefused() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signer.sign(1, account.digest(1, address(usdc), 0, GAS, data));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.WrongLeaf.selector, 0, 1));
        account.execute(address(usdc), 0, data, GAS, pqSig);
    }

    /// The signature covers target, value and data: changing any of them breaks it.
    function testFuzz_SignatureBindsTheCall(address target, uint256 value, bytes memory data)
        public
    {
        bytes memory good = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(signer, address(usdc), 0, good);
        vm.assume(target != address(usdc) || value != 0 || keccak256(data) != keccak256(good));
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(target, value, data, GAS, pqSig);
    }

    function test_SignatureForAnotherAccountOrChainRefused() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        // The same tree's account under a second factory.
        QuantumAccountFactory otherFactory = new QuantumAccountFactory(factory);
        QuantumAccount twin = QuantumAccount(
            payable(otherFactory.createAccount(everydayKey, signer.pubSeed(), signer.root(), CAP))
        );
        bytes memory forTwin = signer.sign(0, twin.digest(0, address(usdc), 0, GAS, data));
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(address(usdc), 0, data, GAS, forTwin);

        bytes memory here = signed(signer, address(usdc), 0, data);
        vm.chainId(46_630);
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(address(usdc), 0, data, GAS, here);
    }

    function test_SignatureFromAnotherTreeRefused() public {
        OqaSigner other = newSigner("other");
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(other, address(usdc), 0, data);
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(address(usdc), 0, data, GAS, pqSig);
    }

    function test_BadEncodingRefused() public {
        bytes memory data = "";
        bytes memory pqSig = signed(signer, stranger, 0, data);
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(stranger, 0, data, GAS, bytes.concat(pqSig, bytes1(0)));
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(stranger, 0, data, GAS, "");
    }

    /// A failed call still spends its key and does not revert, so the signature cannot be
    /// used again and nothing is ever signed twice with one key.
    function test_FailedCallSpendsTheKey() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1e30));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        vm.expectEmit(address(account));
        emit IQuantumAccount.Executed(0, address(usdc), 0, false);
        (bool ok, bytes memory result) = account.execute(address(usdc), 0, data, GAS, pqSig);
        assertFalse(ok);
        assertGt(result.length, 0);
        assertEq(account.nextLeaf(), 1);
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.WrongLeaf.selector, 1, 0));
        account.execute(address(usdc), 0, data, GAS, pqSig);
    }

    // ------------------------------------------------------------------ signed gas (M2)

    /// The target receives exactly the signed gas, whatever the transaction was sent with.
    function testFuzz_CallGetsExactlyTheSignedGas(uint256 gas, uint256 txGas) public {
        GasProbe probe = new GasProbe();
        gas = bound(gas, 30_000, 2_000_000);
        txGas = bound(txGas, gas * 64 / 63 + 400_000, 30_000_000);
        bytes memory data = abi.encodeCall(GasProbe.probe, ());
        bytes memory pqSig = signedWith(signer, address(probe), 0, gas, data);
        account.execute{gas: txGas}(address(probe), 0, data, gas, pqSig);
        // gasleft() is read a few opcodes into the call.
        assertLe(probe.arrived(), gas);
        assertGe(probe.arrived(), gas - 200);
    }

    /// M2: a submitter starves a proxied token's inner call. Whatever gas the transaction
    /// carries, it either reverts before the call with the key unspent, or the call gets its
    /// signed gas and succeeds: the key is never burnt on a starved call.
    function testFuzz_StarvedProxyCallNeverBurnsTheKey(uint256 txGas) public {
        NeedyImplementation impl = new NeedyImplementation();
        DelegatingProxy proxy = new DelegatingProxy(address(impl));
        uint256 gas = 400_000;
        bytes memory data = abi.encodeCall(NeedyImplementation.work, (300_000));
        bytes memory pqSig = signedWith(signer, address(proxy), 0, gas, data);
        txGas = bound(txGas, 100_000, 2_000_000);
        try account.execute{gas: txGas}(address(proxy), 0, data, gas, pqSig) returns (
            bool ok, bytes memory
        ) {
            assertTrue(ok);
            assertEq(NeedyImplementation(address(proxy)).done(), 1);
            assertEq(account.nextLeaf(), 1);
        } catch (bytes memory err) {
            // NotEnoughGas, or out of gas before the check: nothing spent either way.
            assertTrue(err.length == 0 || bytes4(err) == IQuantumAccount.NotEnoughGas.selector);
            assertEq(account.nextLeaf(), 0);
            assertEq(NeedyImplementation(address(proxy)).done(), 0);
        }
    }

    function test_StarvedCallRevertsAndCanBeResent() public {
        NeedyImplementation impl = new NeedyImplementation();
        DelegatingProxy proxy = new DelegatingProxy(address(impl));
        uint256 gas = 400_000;
        bytes memory data = abi.encodeCall(NeedyImplementation.work, (300_000));
        bytes memory pqSig = signedWith(signer, address(proxy), 0, gas, data);
        vm.expectRevert(IQuantumAccount.NotEnoughGas.selector);
        account.execute{gas: 500_000}(address(proxy), 0, data, gas, pqSig);
        assertEq(account.nextLeaf(), 0);
        (bool ok,) = account.execute{gas: 2_000_000}(address(proxy), 0, data, gas, pqSig);
        assertTrue(ok);
        assertEq(NeedyImplementation(address(proxy)).done(), 1);
        assertEq(account.nextLeaf(), 1);
    }

    /// A call that runs out of its signed gas fails and spends the key: the signer chose too
    /// little, and the signature is bound to that amount.
    function test_TooLittleSignedGasSpendsTheKey() public {
        GasBurner burner = new GasBurner();
        bytes memory data = abi.encodeCall(GasBurner.burn, ());
        bytes memory pqSig = signed(signer, address(burner), 0, data);
        vm.expectEmit(address(account));
        emit IQuantumAccount.Executed(0, address(burner), 0, false);
        (bool ok,) = account.execute{gas: 2_000_000}(address(burner), 0, data, GAS, pqSig);
        assertFalse(ok);
        assertEq(account.nextLeaf(), 1);
    }

    /// A target that returns a flood of data cannot make execute run out of gas after the
    /// call: the data is cut, the key is spent once, and the call counts as made.
    function test_ReturnDataIsCut() public {
        ReturnBomb bomb = new ReturnBomb();
        uint256 gas = 1_000_000;
        bytes memory pqSig = signedWith(signer, address(bomb), 0, gas, "");
        (bool ok, bytes memory result) =
            account.execute{gas: 3_000_000}(address(bomb), 0, "", gas, pqSig);
        assertTrue(ok);
        assertEq(result.length, account.MAX_RETURN());
        assertEq(account.nextLeaf(), 1);
    }

    /// N2: a signed gas above MAX_CALL_GAS could never fit a block. It is refused with its
    /// own error before the signature is checked, the leaf unspent, overflow included.
    function testFuzz_GasAboveTheCeilingRefused(uint256 gas) public {
        uint256 max = account.MAX_CALL_GAS();
        gas = bound(gas, max + 1, type(uint256).max);
        bytes memory pqSig = signedWith(signer, address(usdc), 0, gas, "");
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.CallGasTooHigh.selector, gas, max));
        account.execute(address(usdc), 0, "", gas, pqSig);
        assertEq(account.nextLeaf(), 0);
    }

    /// N2: a message signed with exactly MAX_CALL_GAS lands, and its target gets all of it.
    function test_CeilingGasLands() public {
        GasProbe probe = new GasProbe();
        uint256 max = account.MAX_CALL_GAS();
        bytes memory data = abi.encodeCall(GasProbe.probe, ());
        bytes memory pqSig = signedWith(signer, address(probe), 0, max, data);
        (bool ok,) = account.execute{gas: 11_000_000}(address(probe), 0, data, max, pqSig);
        assertTrue(ok);
        assertGe(probe.arrived(), max - 200);
        assertEq(account.nextLeaf(), 1);
    }

    function testFuzz_SignatureBindsTheGas(uint256 gas) public {
        vm.assume(gas != GAS);
        gas = bound(gas, 0, 5_000_000);
        vm.assume(gas != GAS);
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(address(usdc), 0, data, gas, pqSig);
    }

    function test_AnyoneMaySubmit() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        vm.prank(address(0xbeef));
        account.execute(address(usdc), 0, data, GAS, pqSig);
        assertEq(usdc.balanceOf(stranger), 1);
    }

    // ------------------------------------------------------------------ self calls

    function test_SettersOnlyThroughExecute() public {
        bytes[5] memory calls = [
            abi.encodeCall(QuantumAccount.rotate, (bytes32("p"), bytes32("r"))),
            abi.encodeCall(QuantumAccount.setEverydayKey, (stranger)),
            abi.encodeCall(QuantumAccount.setDailyCap, (1)),
            abi.encodeCall(QuantumAccount.allowMarket, (address(markets[0]))),
            abi.encodeCall(QuantumAccount.disallowMarket, (address(markets[0])))
        ];
        address[3] memory callers = [everydayKey, stranger, address(qFactory)];
        for (uint256 i; i < 5; ++i) {
            for (uint256 c; c < 3; ++c) {
                vm.prank(callers[c]);
                (bool ok, bytes memory err) = address(account).call(calls[i]);
                assertFalse(ok);
                assertEq(err, abi.encodeWithSelector(IQuantumAccount.OnlySelf.selector, callers[c]));
            }
        }
    }

    function test_SetEverydayKeyAndCap() public {
        vm.recordLogs();
        exec(address(account), 0, abi.encodeCall(QuantumAccount.setEverydayKey, (stranger)));
        assertEq(account.everydayKey(), stranger);
        // The new key is an indexed topic, so it can be looked up by address.
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs[0].emitter, address(account));
        assertEq(logs[0].topics.length, 2);
        assertEq(logs[0].topics[0], IQuantumAccount.EverydayKeyChanged.selector);
        assertEq(logs[0].topics[1], bytes32(uint256(uint160(stranger))));
        exec(address(account), 0, abi.encodeCall(QuantumAccount.setDailyCap, (5)));
        assertEq(account.dailyCap(), 5);
        vm.expectRevert(
            abi.encodeWithSelector(IQuantumAccount.NotEverydayKey.selector, everydayKey)
        );
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (address(markets[0]), 1)));
        // Zero removes everyday access.
        exec(address(account), 0, abi.encodeCall(QuantumAccount.setEverydayKey, (address(0))));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.NotEverydayKey.selector, stranger));
        vm.prank(stranger);
        account.everyday(address(usdc), abi.encodeCall(IERC20.approve, (address(markets[0]), 1)));
    }

    function test_RotateStartsANewTree() public {
        OqaSigner next = newSigner("next");
        exec(
            address(account),
            0,
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), next.root()))
        );
        assertEq(account.nextLeaf(), 0);
        assertEq(account.root(), next.root());
        assertEq(account.pubSeed(), next.pubSeed());

        // The old tree's next key no longer signs; the new tree's leaf 0 does.
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory old = signer.sign(0, account.digest(0, address(usdc), 0, GAS, data));
        vm.expectRevert(IQuantumAccount.InvalidSignature.selector);
        account.execute(address(usdc), 0, data, GAS, old);
        bytes memory fresh = signed(next, address(usdc), 0, data);
        account.execute(address(usdc), 0, data, GAS, fresh);
        assertEq(usdc.balanceOf(stranger), 1);
    }

    /// L1: the digest binds the current tree, so the same leaf number on a new tree signs a
    /// different digest.
    function test_DigestBindsTheTree() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes32 before = account.digest(0, address(usdc), 0, GAS, data);
        OqaSigner next = newSigner("next");
        exec(
            address(account),
            0,
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), next.root()))
        );
        assertTrue(account.digest(0, address(usdc), 0, GAS, data) != before);
    }

    /// L1: rotate refuses a zero root, the current root and the current public seed. Through
    /// execute on an ordinary leaf, the call fails and the key is spent; nothing changes.
    function test_RotateRefusesNoNewTree() public {
        OqaSigner next = newSigner("next");
        bytes32 root0 = signer.root();
        bytes32 seed0 = signer.pubSeed();
        bytes[3] memory bad = [
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), bytes32(0))),
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), root0)),
            abi.encodeCall(QuantumAccount.rotate, (seed0, next.root()))
        ];
        for (uint256 i; i < 3; ++i) {
            (bool ok, bytes memory err) = exec(address(account), 0, bad[i]);
            assertFalse(ok);
            assertEq(bytes4(err), IQuantumAccount.InvalidRotate.selector);
            assertEq(account.root(), root0);
            assertEq(account.pubSeed(), seed0);
            assertEq(account.nextLeaf(), i + 1);
        }
        bytes32 nextRoot = next.root();
        vm.expectRevert(IQuantumAccount.InvalidRotate.selector);
        vm.prank(address(account));
        account.rotate(seed0, nextRoot);
    }

    /// N5: the account never goes back to any tree it has had: not its root, not its public
    /// seed, however many rotations ago.
    function test_RotateNeverReturnsToAnEarlierTree() public {
        OqaSigner b = newSigner("b");
        OqaSigner c = newSigner("c");
        bytes32 rootA = signer.root();
        bytes32 seedA = signer.pubSeed();
        // A -> B -> C, as the account's own signer would.
        vm.startPrank(address(account));
        account.rotate(b.pubSeed(), b.root());
        account.rotate(c.pubSeed(), c.root());
        assertTrue(account.hadRoot(rootA) && account.hadRoot(b.root()) && account.hadRoot(c.root()));
        assertTrue(account.hadPubSeed(seedA) && account.hadPubSeed(b.pubSeed()));
        bytes32 fresh = keccak256("fresh");
        bytes32[2][4] memory bad =
            [[seedA, rootA], [b.pubSeed(), b.root()], [fresh, rootA], [seedA, fresh]];
        for (uint256 i; i < 4; ++i) {
            vm.expectRevert(IQuantumAccount.InvalidRotate.selector);
            account.rotate(bad[i][0], bad[i][1]);
        }
        vm.stopPrank();
        assertEq(account.root(), c.root());
    }

    /// N5 at the last leaf: a rotate back to an earlier tree is refused before the signature,
    /// with the leaf unspent.
    function test_LastLeafRefusesAnEarlierTree() public {
        OqaSigner b = newSigner("b");
        bytes32 rootA = signer.root();
        bytes32 seedA = signer.pubSeed();
        (bytes32 seedB, bytes32 rootB) = (b.pubSeed(), b.root());
        vm.prank(address(account));
        account.rotate(seedB, rootB);
        setNextLeaf(1023);
        bytes memory back = abi.encodeCall(QuantumAccount.rotate, (seedA, rootA));
        bytes memory pqSig = b.sign(1023, account.digest(1023, address(account), 0, GAS, back));
        vm.expectRevert(IQuantumAccount.InvalidRotate.selector);
        account.execute(address(account), 0, back, GAS, pqSig);
        assertEq(account.nextLeaf(), 1023);
    }

    /// The last leaf makes only a plain rotate that cannot fail. Everything else is refused
    /// before the signature is checked, so the leaf stays unspent and a correct rotate can
    /// still be signed by a signer that refuses these first.
    function test_LastLeafOnlyRotates() public {
        setNextLeaf(1023);
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 1));
        bytes memory pqSig = signed(signer, address(usdc), 0, data);
        vm.expectRevert(IQuantumAccount.LastLeafIsForRotate.selector);
        account.execute(address(usdc), 0, data, GAS, pqSig);

        // Rotate with extra bytes, with value, or with less than ROTATE_GAS is not plain.
        OqaSigner next = newSigner("next");
        bytes memory rot = abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), next.root()));
        bytes memory padded = bytes.concat(rot, bytes1(0));
        pqSig = signed(signer, address(account), 0, padded);
        vm.expectRevert(IQuantumAccount.LastLeafIsForRotate.selector);
        account.execute(address(account), 0, padded, GAS, pqSig);
        pqSig = signed(signer, address(account), 1, rot);
        vm.expectRevert(IQuantumAccount.LastLeafIsForRotate.selector);
        account.execute(address(account), 1, rot, GAS, pqSig);
        uint256 low = account.ROTATE_GAS() - 1;
        pqSig = signedWith(signer, address(account), 0, low, rot);
        vm.expectRevert(IQuantumAccount.LastLeafIsForRotate.selector);
        account.execute(address(account), 0, rot, low, pqSig);

        // A rotate rotate itself would refuse.
        bytes[3] memory bad = [
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), bytes32(0))),
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), signer.root())),
            abi.encodeCall(QuantumAccount.rotate, (signer.pubSeed(), next.root()))
        ];
        for (uint256 i; i < 3; ++i) {
            pqSig = signed(signer, address(account), 0, bad[i]);
            vm.expectRevert(IQuantumAccount.InvalidRotate.selector);
            account.execute(address(account), 0, bad[i], GAS, pqSig);
        }
        assertEq(account.nextLeaf(), 1023);

        // The plain rotate, with exactly ROTATE_GAS.
        uint256 g = account.ROTATE_GAS();
        pqSig = signedWith(signer, address(account), 0, g, rot);
        account.execute(address(account), 0, rot, g, pqSig);
        assertEq(account.nextLeaf(), 0);
        assertEq(account.root(), next.root());
    }

    function test_UsedUpTreeRefusesEverything() public {
        setNextLeaf(1024);
        vm.expectRevert(IQuantumAccount.TreeUsedUp.selector);
        account.execute(stranger, 0, "", GAS, "");
    }

    function test_ReceivesNative() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(account).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(account).balance, 11 ether);
    }

    // ------------------------------------------------------------------ everyday

    function test_EverydayFullMarginRound() public {
        address mk = address(markets[0]);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 5000e6)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (5000e6)));
        assertEq(markets[0].margin(address(account)), 5000e6);
        assertEq(account.spentToday(), 5000e6);

        updatePrices();
        everyday(mk, abi.encodeCall(IPerpMarket.trade, (int256(100e18), type(uint256).max)));
        (int256 size,,) = markets[0].positions(address(account));
        assertEq(size, 100e18);
        everyday(mk, abi.encodeCall(IPerpMarket.settleFunding, (address(account))));
        everyday(mk, abi.encodeCall(IPerpMarket.close, (0)));
        (size,,) = markets[0].positions(address(account));
        assertEq(size, 0);

        uint256 before = usdc.balanceOf(address(account));
        uint256 margin = markets[0].margin(address(account));
        everyday(mk, abi.encodeCall(IPerpMarket.withdrawMargin, (margin)));
        // Withdrawn margin lands back in the account, and does not refund the cap.
        assertEq(usdc.balanceOf(address(account)), before + margin);
        assertEq(account.spentToday(), 5000e6);
    }

    function test_EverydayLiquidityRound() public {
        address mk = address(markets[1]);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 1000e6)));
        bytes memory out = everyday(mk, abi.encodeCall(IMarketVault.depositLiquidity, (1000e6)));
        uint256 shares = abi.decode(out, (uint256));
        assertEq(markets[1].sharesOf(address(account)), shares);
        everyday(mk, abi.encodeCall(IMarketVault.requestWithdrawal, (shares)));
        vm.warp(vm.getBlockTimestamp() + 25 hours);
        updatePrices();
        uint256 before = usdc.balanceOf(address(account));
        out = everyday(mk, abi.encodeCall(IMarketVault.withdrawLiquidity, ()));
        // Redeemed liquidity lands back in the account.
        assertEq(usdc.balanceOf(address(account)), before + abi.decode(out, (uint256)));
        assertGt(abi.decode(out, (uint256)), 0);
        assertEq(markets[1].sharesOf(address(account)), 0);
        // A new UTC day: the deposit no longer counts.
        assertEq(account.spentToday(), 0);
    }

    function test_DailyCapOnDeposits() public {
        address mk = address(markets[0]);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, CAP)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (CAP - 1)));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.DailyCapExceeded.selector, 2, 1));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (2)));
        // Liquidity deposits count against the same cap.
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.DailyCapExceeded.selector, 2, 1));
        everyday(address(markets[1]), abi.encodeCall(IMarketVault.depositLiquidity, (2)));
        // An approval may not exceed what is left today.
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.DailyCapExceeded.selector, 2, 1));
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 2)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (1)));
        assertEq(account.spentToday(), CAP);
    }

    function test_DailyCapResetsAtUtcMidnight() public {
        address mk = address(markets[0]);
        uint256 nextDay = (vm.getBlockTimestamp() / 1 days + 1) * 1 days;
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, CAP)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (CAP)));
        vm.warp(nextDay - 1);
        assertEq(account.spentToday(), CAP);
        vm.warp(nextDay);
        assertEq(account.spentToday(), 0);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, CAP)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (CAP)));
        assertEq(account.spentToday(), CAP);
    }

    function test_LoweredCapBelowSpentLeavesNothing() public {
        address mk = address(markets[0]);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 5000e6)));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (5000e6)));
        exec(address(account), 0, abi.encodeCall(QuantumAccount.setDailyCap, (1000e6)));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.DailyCapExceeded.selector, 1, 0));
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (1)));
        // Approving zero, to take an allowance back, always works.
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 0)));
    }

    function test_EverydayOnlyByTheKey() public {
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.NotEverydayKey.selector, stranger));
        vm.prank(stranger);
        account.everyday(address(markets[0]), abi.encodeCall(IPerpMarket.depositMargin, (1)));
    }

    function test_EverydayRefusesOtherTargets() public {
        address[4] memory targets =
            [stranger, address(account), address(factory), address(pools[0])];
        for (uint256 i; i < 4; ++i) {
            vm.expectRevert(
                abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, targets[i])
            );
            everyday(targets[i], abi.encodeCall(IPerpMarket.depositMargin, (1)));
        }
        // Approvals only to an allowed market.
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, stranger));
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (stranger, 1)));
    }

    // ------------------------------------------------------------------ allowed markets (M4)

    /// M4: anyone can launch a market; the everyday key cannot use it until the account
    /// allows it through execute.
    function test_NewMarketUnusableUntilAllowed() public {
        factory.registerPool(address(pools[2]), 0);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        address attacker = makeAddr("attacker");
        uint256 stake = MarketTiers.params(MarketTiers.Tier.Guarded).minCreatorStake;
        deal(address(usdc), attacker, stake);
        vm.startPrank(attacker);
        usdc.approve(address(factory), stake);
        (address rogue,) = factory.createMarket(address(pools[2]), MarketTiers.Tier.Guarded, stake);
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, rogue));
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (rogue, 1)));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, rogue));
        everyday(rogue, abi.encodeCall(IPerpMarket.depositMargin, (1)));

        exec(address(account), 0, abi.encodeCall(QuantumAccount.allowMarket, (rogue)));
        assertTrue(account.isMarketAllowed(rogue));
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (rogue, 1)));
    }

    /// Only a market of the configured factory can be allowed.
    function test_AllowOnlyFactoryMarkets() public {
        address[3] memory others = [stranger, address(usdc), address(pools[0])];
        for (uint256 i; i < 3; ++i) {
            (bool ok, bytes memory err) =
                exec(address(account), 0, abi.encodeCall(QuantumAccount.allowMarket, (others[i])));
            assertFalse(ok);
            assertEq(err, abi.encodeWithSelector(IQuantumAccount.NotAMarket.selector, others[i]));
            assertFalse(account.isMarketAllowed(others[i]));
        }
    }

    function test_DisallowStopsTheEverydayKey() public {
        address mk = address(markets[0]);
        vm.expectEmit(address(account));
        emit IQuantumAccount.MarketDisallowed(mk);
        exec(address(account), 0, abi.encodeCall(QuantumAccount.disallowMarket, (mk)));
        assertFalse(account.isMarketAllowed(mk));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, mk));
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 1)));
        vm.expectRevert(abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, mk));
        everyday(mk, abi.encodeCall(IPerpMarket.withdrawMargin, (1)));
        // The other market is untouched.
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (address(markets[1]), 1)));
    }

    function test_NewAccountAllowsNothing() public {
        QuantumAccount fresh = QuantumAccount(
            payable(qFactory.createAccount(everydayKey, bytes32("p"), bytes32("r"), CAP))
        );
        assertFalse(fresh.isMarketAllowed(address(markets[0])));
        vm.expectRevert(
            abi.encodeWithSelector(IQuantumAccount.MarketNotAllowed.selector, address(markets[0]))
        );
        vm.prank(everydayKey);
        fresh.everyday(address(markets[0]), abi.encodeCall(IPerpMarket.depositMargin, (1)));
    }

    function test_EverydayRefusesOtherCalls() public {
        address mk = address(markets[0]);
        bytes[8] memory onMarket = [
            abi.encodeCall(IPerpMarket.liquidate, (stranger)),
            abi.encodeCall(IPerpMarket.closeExpired, (stranger)),
            abi.encodeCall(IMarketVault.depositCreatorStake, (1)),
            abi.encodeCall(IMarketVault.requestStakeWithdrawal, (1)),
            abi.encodeCall(IMarketVault.startWindDown, ()),
            abi.encodeCall(IMarketVault.claimTreasury, ()),
            // Allowed functions with trailing bytes.
            bytes.concat(abi.encodeCall(IPerpMarket.withdrawMargin, (1)), bytes1(0)),
            bytes.concat(abi.encodeCall(IPerpMarket.depositMargin, (1)), bytes32(0))
        ];
        for (uint256 i; i < onMarket.length; ++i) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    IQuantumAccount.CallNotAllowed.selector, mk, bytes4(onMarket[i])
                )
            );
            everyday(mk, onMarket[i]);
        }
        bytes[4] memory onToken = [
            abi.encodeCall(IERC20.transfer, (stranger, 1)),
            abi.encodeCall(IERC20.transferFrom, (address(account), stranger, 1)),
            abi.encodeWithSignature("increaseAllowance(address,uint256)", mk, 1),
            bytes.concat(abi.encodeCall(IERC20.approve, (mk, 1)), bytes1(0))
        ];
        for (uint256 i; i < onToken.length; ++i) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    IQuantumAccount.CallNotAllowed.selector, address(usdc), bytes4(onToken[i])
                )
            );
            everyday(address(usdc), onToken[i]);
        }
        vm.expectRevert(
            abi.encodeWithSelector(IQuantumAccount.CallNotAllowed.selector, mk, bytes4(0))
        );
        everyday(mk, hex"aabbcc");
    }

    function test_EverydayBubblesMarketReverts() public {
        vm.expectRevert();
        everyday(address(markets[0]), abi.encodeCall(IPerpMarket.withdrawMargin, (1)));
        assertEq(account.spentToday(), 0);
    }

    function test_EverydayEmits() public {
        address mk = address(markets[0]);
        everyday(address(usdc), abi.encodeCall(IERC20.approve, (mk, 7)));
        vm.expectEmit(address(account));
        emit IQuantumAccount.EverydayCall(mk, IPerpMarket.depositMargin.selector, 7);
        everyday(mk, abi.encodeCall(IPerpMarket.depositMargin, (7)));
    }

    // ------------------------------------------------------------------ surface

    /// No owner, admin, upgrade or pause: every external function of the account and the
    /// factory is one of these.
    function test_Surface() public view {
        string[] memory accountFns = _methods("QuantumAccount");
        string[24] memory allowed = [
            "CALL_OVERHEAD()",
            "MAX_CALL_GAS()",
            "MAX_RETURN()",
            "hadPubSeed(bytes32)",
            "hadRoot(bytes32)",
            "ROTATE_GAS()",
            "allowMarket(address)",
            "disallowMarket(address)",
            "isMarketAllowed(address)",
            "dailyCap()",
            "digest(uint256,address,uint256,uint256,bytes)",
            "everyday(address,bytes)",
            "everydayKey()",
            "execute(address,uint256,bytes,uint256,bytes)",
            "initialize(address,bytes32,bytes32,uint256)",
            "marginToken()",
            "marketFactory()",
            "nextLeaf()",
            "pubSeed()",
            "root()",
            "rotate(bytes32,bytes32)",
            "setDailyCap(uint256)",
            "setEverydayKey(address)",
            "spentToday()"
        ];
        assertEq(accountFns.length, 24);
        for (uint256 i; i < accountFns.length; ++i) {
            bool found;
            for (uint256 k; k < 24; ++k) {
                if (keccak256(bytes(accountFns[i])) == keccak256(bytes(allowed[k]))) found = true;
            }
            assertTrue(found, accountFns[i]);
        }
        string[] memory factoryFns = _methods("QuantumAccountFactory");
        assertEq(factoryFns.length, 4);
        assertEq(factoryFns[0], "createAccount(address,bytes32,bytes32,uint256)");
        assertEq(factoryFns[1], "implementation()");
        assertEq(factoryFns[2], "marketFactory()");
        assertEq(factoryFns[3], "predictAddress(bytes32,bytes32)");
    }

    function _methods(string memory name) internal view returns (string[] memory) {
        string memory path = string.concat(vm.projectRoot(), "/out/", name, ".sol/", name, ".json");
        return vm.parseJsonKeys(vm.readFile(path), ".methodIdentifiers");
    }
}
