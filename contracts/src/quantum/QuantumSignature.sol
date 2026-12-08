// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

/// @title QuantumSignature
/// @notice Verifies OQA1 signatures, the hash-based signatures of quantum accounts: WOTS+
///         one-time keys (w = 16, 67 chains) as the 1024 leaves of a Merkle tree of height 10.
///         Every hash is keccak256 over the packed fields, with 6-byte domain tags:
///
///         - Chain step: F(x, leaf, i, j) = keccak256("OQA1f_", pubSeed, uint32 leaf, uint8 i,
///           uint8 j, x), for step j from 0 to 14.
///         - Leaf: keccak256("OQA1pk", pubSeed, uint32 leaf, e(0), ..., e(66)), e(i) the end of
///           chain i.
///         - Node: keccak256("OQA1nd", pubSeed, uint8 level, uint32 index, left, right), level 1
///           to 10, index within the level; the root is level 10, index 0.
///
///         A digest is signed as 67 base-16 digits: its 64 nibbles, most significant first, then
///         the checksum (the sum of 15 - digit over those 64) as 3 digits, most significant
///         first. Chain i of the signature sits at position d(i); verifying finishes it to 15,
///         rebuilds the leaf and climbs the authentication path to the root.
/// @dev The hashing runs in assembly over one reused buffer past the free memory pointer, laid
///      out exactly as abi.encodePacked lays out the fields.
library QuantumSignature {
    /// Chains per one-time key: 64 digest digits and 3 checksum digits.
    uint256 internal constant CHAINS = 67;
    /// Tree height.
    uint256 internal constant HEIGHT = 10;
    /// One-time keys per tree.
    uint256 internal constant LEAVES = 1024;
    /// Steps from a chain's start to its end.
    uint256 internal constant STEPS = 15;
    /// Length of an encoded signature: abi.encode(uint32 leaf, bytes32[67] sig,
    /// bytes32[10] authPath).
    uint256 internal constant ENCODED_LENGTH = 32 * (1 + CHAINS + HEIGHT);

    /// The domain tags, left-aligned in a word as abi.encodePacked writes a bytes6.
    uint256 private constant F_TAG = 0x4f514131665f << 208; // "OQA1f_"
    uint256 private constant LEAF_TAG = 0x4f514131706b << 208; // "OQA1pk"
    uint256 private constant NODE_TAG = 0x4f5141316e64 << 208; // "OQA1nd"

    /// @notice The 67 digits `digest` is signed as.
    function digits(bytes32 digest) internal pure returns (uint8[67] memory d) {
        uint256 checksum = 0;
        for (uint256 k; k < 64; ++k) {
            // forge-lint: disable-next-line(unsafe-typecast)
            uint8 digit = uint8(uint256(digest) >> (252 - 4 * k)) & 0x0f;
            d[k] = digit;
            checksum += STEPS - digit;
        }
        // The checksum is at most 960: three digits.
        // forge-lint: disable-start(unsafe-typecast)
        d[64] = uint8(checksum >> 8) & 0x0f;
        d[65] = uint8(checksum >> 4) & 0x0f;
        d[66] = uint8(checksum) & 0x0f;
        // forge-lint: disable-end(unsafe-typecast)
    }

    /// @notice The root that `sig` and `authPath` lead to for `digest` signed with one-time key
    ///         `leaf` under `pubSeed`. The signature is valid when this is the account's root.
    function rootFrom(
        bytes32 pubSeed,
        uint256 leaf,
        bytes32 digest,
        bytes32[67] memory sig,
        bytes32[10] memory authPath
    ) internal pure returns (bytes32 node) {
        uint8[67] memory d = digits(digest);
        uint256 fTag = F_TAG;
        uint256 leafTag = LEAF_TAG;
        uint256 nodeTag = NODE_TAG;
        // Hashes in scratch buffers: the 67 chains and 10 tree levels cost too much gas through
        // abi.encodePacked, which allocates on every step.
        // slither-disable-next-line assembly
        assembly ("memory-safe") {
            // Two buffers past the free memory pointer, never allocated: f for chain steps and
            // nodes (107 bytes), pk for the leaf (2186 bytes).
            let f := mload(0x40)
            let pk := add(f, 0x80)

            // pk = "OQA1pk" | pubSeed | uint32 leaf | e(0) | ... | e(66). The writes go from
            // the right so each 32-byte store only overwrites bytes still to be written.
            mstore(add(pk, 10), leaf)
            mstore(pk, leafTag)
            mstore(add(pk, 6), pubSeed)

            // f = "OQA1f_" | pubSeed | uint32 leaf | uint8 i | uint8 j | x
            for { let i := 0 } lt(i, 67) { i := add(i, 1) } {
                mstore(add(f, 12), or(shl(16, leaf), shl(8, i)))
                mstore(f, fTag)
                mstore(add(f, 6), pubSeed)
                let x := mload(add(sig, mul(i, 32)))
                for { let j := mload(add(d, mul(i, 32))) } lt(j, 15) { j := add(j, 1) } {
                    mstore8(add(f, 43), j)
                    mstore(add(f, 44), x)
                    x := keccak256(f, 76)
                }
                mstore(add(add(pk, 42), mul(i, 32)), x)
            }
            node := keccak256(pk, 2186)

            // f = "OQA1nd" | pubSeed | uint8 level | uint32 index | left | right
            let index := leaf
            for { let level := 0 } lt(level, 10) { level := add(level, 1) } {
                let sibling := mload(add(authPath, mul(level, 32)))
                let parent := shr(1, index)
                mstore(add(f, 11), or(shl(32, add(level, 1)), parent))
                mstore(f, nodeTag)
                mstore(add(f, 6), pubSeed)
                switch and(index, 1)
                case 0 {
                    mstore(add(f, 43), node)
                    mstore(add(f, 75), sibling)
                }
                default {
                    mstore(add(f, 43), sibling)
                    mstore(add(f, 75), node)
                }
                node := keccak256(f, 107)
                index := parent
            }
        }
    }

    /// @notice Whether `pqSig`, abi.encode(uint32 leaf, bytes32[67] sig, bytes32[10] authPath),
    ///         signs `digest` with one-time key `leaf` of the tree with `root` under `pubSeed`.
    ///         An encoding of any other length, or a leaf past the tree, is invalid.
    function verify(
        bytes32 pubSeed,
        bytes32 root,
        uint256 leaf,
        bytes32 digest,
        bytes calldata pqSig
    ) internal pure returns (bool) {
        if (pqSig.length != ENCODED_LENGTH || leaf >= LEAVES) return false;
        (uint32 signedLeaf, bytes32[67] memory sig, bytes32[10] memory authPath) =
            abi.decode(pqSig, (uint32, bytes32[67], bytes32[10]));
        if (signedLeaf != leaf) return false;
        return rootFrom(pubSeed, leaf, digest, sig, authPath) == root;
    }

    /// @notice The leaf an encoded signature names. Reverts unless it is a uint32 in the
    ///         encoding's first word.
    function leafOf(bytes calldata pqSig) internal pure returns (uint256) {
        return abi.decode(pqSig[:32], (uint32));
    }
}
