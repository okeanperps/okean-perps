// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {QuantumSignature} from "../../src/quantum/QuantumSignature.sol";
import {OqaSigner} from "./OqaSigner.sol";

/// @notice Calls the library with calldata, as the account does.
contract SignatureHarness {
    function verify(bytes32 pubSeed, bytes32 root, uint256 leaf, bytes32 digest, bytes calldata s)
        external
        pure
        returns (bool)
    {
        return QuantumSignature.verify(pubSeed, root, leaf, digest, s);
    }

    function rootFrom(
        bytes32 pubSeed,
        uint256 leaf,
        bytes32 digest,
        bytes32[67] memory sig,
        bytes32[10] memory path
    ) external pure returns (bytes32) {
        return QuantumSignature.rootFrom(pubSeed, leaf, digest, sig, path);
    }

    function digits(bytes32 digest) external pure returns (uint8[67] memory) {
        return QuantumSignature.digits(digest);
    }
}

contract QuantumSignatureTest is Test {
    SignatureHarness internal h;
    OqaSigner internal signer;
    bytes32 internal pubSeed;
    bytes32 internal root;

    function setUp() public {
        h = new SignatureHarness();
        uint256[] memory real = new uint256[](4);
        (real[0], real[1], real[2], real[3]) = (0, 1, 682, 1023);
        signer = new OqaSigner(keccak256("test seed"), keccak256("test pub seed"), real);
        pubSeed = signer.pubSeed();
        root = signer.root();
    }

    // ------------------------------------------------------------------ digits

    function test_DigitsOfZeroDigest() public view {
        uint8[67] memory d = h.digits(bytes32(0));
        for (uint256 k; k < 64; ++k) {
            assertEq(d[k], 0);
        }
        // Checksum 64 * 15 = 960 = 0x3c0.
        assertEq(d[64], 3);
        assertEq(d[65], 12);
        assertEq(d[66], 0);
    }

    function test_DigitsOfFullDigest() public view {
        uint8[67] memory d = h.digits(bytes32(type(uint256).max));
        for (uint256 k; k < 64; ++k) {
            assertEq(d[k], 15);
        }
        assertEq(d[64], 0);
        assertEq(d[65], 0);
        assertEq(d[66], 0);
    }

    function test_DigitsMostSignificantNibbleFirst() public view {
        uint8[67] memory d = h.digits(bytes32(uint256(0xa5) << 248 | 0x3c));
        assertEq(d[0], 0xa);
        assertEq(d[1], 0x5);
        assertEq(d[62], 0x3);
        assertEq(d[63], 0xc);
        // 960 - (10 + 5 + 3 + 12) = 930 = 0x3a2.
        assertEq(d[64], 3);
        assertEq(d[65], 10);
        assertEq(d[66], 2);
    }

    function testFuzz_DigitsMatchPlainCode(bytes32 digest) public view {
        uint8[67] memory a = h.digits(digest);
        uint8[67] memory b = signer.digits(digest);
        for (uint256 k; k < 67; ++k) {
            assertEq(a[k], b[k]);
        }
    }

    // ------------------------------------------------------------------ hashing

    /// The assembly hashing gives what the plain abi.encodePacked code gives, for any inputs.
    function testFuzz_RootFromMatchesPlainCode(
        bytes32 ps,
        uint256 leaf,
        bytes32 digest,
        bytes32 sigSeed,
        bytes32 pathSeed
    ) public view {
        leaf = bound(leaf, 0, 1023);
        bytes32[67] memory sig;
        bytes32[10] memory path;
        for (uint256 i; i < 67; ++i) {
            sig[i] = keccak256(abi.encode(sigSeed, i));
        }
        for (uint256 i; i < 10; ++i) {
            path[i] = keccak256(abi.encode(pathSeed, i));
        }
        assertEq(
            h.rootFrom(ps, leaf, digest, sig, path), signer.rootFrom(ps, leaf, digest, sig, path)
        );
    }

    // ------------------------------------------------------------------ verify

    function test_RealLeavesVerify() public view {
        uint256[4] memory leaves = [uint256(0), 1, 682, 1023];
        for (uint256 k; k < 4; ++k) {
            bytes32 digest = keccak256(abi.encode("message", k));
            bytes memory s = signer.sign(leaves[k], digest);
            assertEq(s.length, QuantumSignature.ENCODED_LENGTH);
            assertTrue(h.verify(pubSeed, root, leaves[k], digest, s));
        }
    }

    function testFuzz_SignedDigestVerifies(bytes32 digest) public view {
        assertTrue(h.verify(pubSeed, root, 1, digest, signer.sign(1, digest)));
    }

    function testFuzz_OtherDigestFails(bytes32 digest, bytes32 other) public view {
        vm.assume(digest != other);
        assertFalse(h.verify(pubSeed, root, 0, other, signer.sign(0, digest)));
    }

    /// Changing any one word of the encoding, the leaf included, breaks the signature.
    function testFuzz_AnyChangedWordFails(bytes32 digest, uint256 word, bytes32 flip) public view {
        vm.assume(flip != 0);
        bytes memory s = signer.sign(0, digest);
        word = bound(word, 0, 77);
        bytes32 v;
        assembly {
            let at := add(add(s, 32), mul(word, 32))
            v := xor(mload(at), flip)
            mstore(at, v)
        }
        if (word == 0) {
            // A leaf that is no uint32 does not decode at all; any other names the wrong leaf.
            try h.verify(pubSeed, root, 0, digest, s) returns (bool ok) {
                assertFalse(ok);
            } catch {}
        } else {
            assertFalse(h.verify(pubSeed, root, 0, digest, s));
        }
    }

    function test_SignatureForOneLeafFailsAtAnother() public view {
        bytes32 digest = keccak256("message");
        bytes memory s = signer.sign(1, digest);
        assertFalse(h.verify(pubSeed, root, 0, digest, s));
        assertFalse(h.verify(pubSeed, root, 2, digest, s));
    }

    function test_OtherPubSeedOrRootFails() public view {
        bytes32 digest = keccak256("message");
        bytes memory s = signer.sign(0, digest);
        assertFalse(h.verify(keccak256("other"), root, 0, digest, s));
        assertFalse(h.verify(pubSeed, keccak256("other"), 0, digest, s));
    }

    function test_WrongLengthFails() public view {
        bytes32 digest = keccak256("message");
        bytes memory s = signer.sign(0, digest);
        assertFalse(h.verify(pubSeed, root, 0, digest, bytes.concat(s, bytes1(0))));
        bytes memory short = new bytes(s.length - 32);
        for (uint256 i; i < short.length; ++i) {
            short[i] = s[i];
        }
        assertFalse(h.verify(pubSeed, root, 0, digest, short));
    }

    function test_LeafPastTheTreeFails() public view {
        bytes32 digest = keccak256("message");
        // A leaf past the tree is refused before any hashing.
        bytes memory s = abi.encode(uint32(1024), signer.chains(0, digest), signer.authPath(0));
        assertFalse(h.verify(pubSeed, root, 1024, digest, s));
    }
}
