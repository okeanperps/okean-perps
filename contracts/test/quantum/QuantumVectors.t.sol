// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {QuantumAccount} from "../../src/quantum/QuantumAccount.sol";
import {IQuantumAccount} from "../../src/quantum/IQuantumAccount.sol";
import {SignatureHarness} from "./QuantumSignature.t.sol";
import {OqaSigner} from "./OqaSigner.sol";
import {QuantumBase} from "./QuantumBase.sol";

/// @notice The shared OQA1 test vectors, written by the TypeScript signer: the contract must
///         compute the same digest, digits and root, and accept the same pqSig, byte for byte.
///         The seeds are public test values, never used by a real account.
contract QuantumVectorsTest is QuantumBase {
    string internal json;
    SignatureHarness internal h;

    function setUp() public override {
        super.setUp();
        json = vm.readFile(
            string.concat(vm.projectRoot(), "/test/quantum/fixtures/oqa1-vectors.json")
        );
        h = new SignatureHarness();
    }

    function test_ParamsAndSeeds() public view {
        assertEq(vm.parseJsonString(json, ".scheme"), "OQA1");
        assertEq(vm.parseJsonUint(json, ".params.w"), 16);
        assertEq(vm.parseJsonUint(json, ".params.chains"), 67);
        assertEq(vm.parseJsonUint(json, ".params.height"), 10);
        assertEq(vm.parseJsonUint(json, ".params.leaves"), 1024);
        assertEq(vm.parseJsonUint(json, ".revision"), 2);
    }

    function test_EveryVector() public {
        uint256 n = _count();
        assertEq(n, 3);
        (bytes32 seed, bytes32 pubSeed) = _keys();
        bytes32 root = vm.parseJsonBytes32(json, ".root");
        // Real keys at the vectors' leaves, from the derived seeds: their leaf hashes check the
        // secret chain starts, which depend on the public seed.
        uint256[] memory real = new uint256[](n);
        for (uint256 k; k < n; ++k) {
            real[k] = vm.parseJsonUint(json, string.concat(".vectors[", vm.toString(k), "].leaf"));
        }
        OqaSigner keys = new OqaSigner(seed, pubSeed, real);
        for (uint256 k; k < n; ++k) {
            _check(k, keys, root);
        }
    }

    /// The rev 2 derivation: one master secret, a seed per chain, a public seed per rotation.
    function _keys() internal view returns (bytes32 seed, bytes32 pubSeed) {
        bytes32 master = keccak256(bytes(vm.parseJsonString(json, ".masterLabel")));
        uint256 chainId = vm.parseJsonUint(json, ".chainId");
        uint32 rotation = uint32(vm.parseJsonUint(json, ".rotation"));
        seed = keccak256(abi.encodePacked(bytes6("OQA1cs"), master, chainId));
        pubSeed = keccak256(abi.encodePacked(bytes6("OQA1ps"), seed, rotation));
    }

    struct Vector {
        uint256 leaf;
        uint256 chainId;
        address account;
        address target;
        uint256 value;
        uint256 gas;
        bytes data;
        bytes32 digest;
        bytes pqSig;
    }

    function _check(uint256 k, OqaSigner keys, bytes32 root) internal {
        string memory v = string.concat(".vectors[", vm.toString(k), "]");
        Vector memory t = _read(v);
        bytes32 pubSeed = keys.pubSeed();
        assertEq(vm.parseJsonBytes32(json, string.concat(v, ".root")), root);
        assertEq(
            keys.leafHash(pubSeed, t.leaf, keys.publicKey(t.leaf)),
            vm.parseJsonBytes32(json, string.concat(v, ".leafHash"))
        );
        // The digest, from the spec's formula.
        assertEq(
            keccak256(
                abi.encode(
                    bytes32("OQA1msg"),
                    t.chainId,
                    t.account,
                    root,
                    t.leaf,
                    t.target,
                    t.value,
                    t.gas,
                    keccak256(t.data)
                )
            ),
            t.digest
        );
        _checkDigits(v, t.digest);
        _checkSignature(v, t, pubSeed, root);
        _checkExecute(t, pubSeed, root);
    }

    function _read(string memory v) internal view returns (Vector memory t) {
        t.leaf = vm.parseJsonUint(json, string.concat(v, ".leaf"));
        t.chainId = vm.parseJsonUint(json, string.concat(v, ".chainId"));
        t.account = vm.parseJsonAddress(json, string.concat(v, ".account"));
        t.target = vm.parseJsonAddress(json, string.concat(v, ".target"));
        t.value = vm.parseJsonUint(json, string.concat(v, ".value"));
        t.gas = vm.parseJsonUint(json, string.concat(v, ".gas"));
        t.data = vm.parseJsonBytes(json, string.concat(v, ".data"));
        t.digest = vm.parseJsonBytes32(json, string.concat(v, ".digest"));
        t.pqSig = vm.parseJsonBytes(json, string.concat(v, ".pqSig"));
    }

    function _checkDigits(string memory v, bytes32 digest) internal view {
        uint256[] memory digits = vm.parseJsonUintArray(json, string.concat(v, ".digits"));
        uint8[67] memory mine = h.digits(digest);
        assertEq(digits.length, 67);
        for (uint256 i; i < 67; ++i) {
            assertEq(mine[i], digits[i]);
        }
    }

    /// The encoding, and the root it leads to.
    function _checkSignature(string memory v, Vector memory t, bytes32 pubSeed, bytes32 root)
        internal
        view
    {
        bytes32[] memory sig = vm.parseJsonBytes32Array(json, string.concat(v, ".sig"));
        bytes32[] memory path = vm.parseJsonBytes32Array(json, string.concat(v, ".authPath"));
        bytes32[67] memory sigFixed;
        bytes32[10] memory pathFixed;
        for (uint256 i; i < 67; ++i) {
            sigFixed[i] = sig[i];
        }
        for (uint256 i; i < 10; ++i) {
            pathFixed[i] = path[i];
        }
        assertEq(keccak256(t.pqSig), keccak256(abi.encode(uint32(t.leaf), sigFixed, pathFixed)));
        assertEq(h.rootFrom(pubSeed, t.leaf, t.digest, sigFixed, pathFixed), root);
        assertTrue(h.verify(pubSeed, root, t.leaf, t.digest, t.pqSig));
    }

    /// An account at the vector's address, on the vector's chain, at the vector's leaf, takes
    /// the pqSig through execute.
    function _checkExecute(Vector memory t, bytes32 pubSeed, bytes32 root) internal {
        vm.chainId(t.chainId);
        vm.etch(t.account, address(account).code);
        vm.store(t.account, bytes32(uint256(0)), bytes32(t.leaf << 160));
        vm.store(t.account, bytes32(uint256(1)), bytes32(uint256(1)));
        vm.store(t.account, bytes32(uint256(2)), root);
        vm.store(t.account, bytes32(uint256(3)), pubSeed);
        vm.deal(t.account, t.value);
        QuantumAccount acct = QuantumAccount(payable(t.account));
        assertEq(acct.digest(t.leaf, t.target, t.value, t.gas, t.data), t.digest);
        vm.expectEmit(t.account);
        emit IQuantumAccount.Executed(t.leaf, t.target, t.value, true);
        (bool ok,) = acct.execute{gas: 2_000_000}(t.target, t.value, t.data, t.gas, t.pqSig);
        assertTrue(ok);
        assertEq(acct.nextLeaf(), t.leaf == 1023 ? 0 : t.leaf + 1);
    }

    function _count() internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(".vectors[", vm.toString(n), "]"))) {
            ++n;
        }
    }
}
