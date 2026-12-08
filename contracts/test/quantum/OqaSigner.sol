// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

/// @notice A test signer for OQA1, written from the scheme's definitions with abi.encodePacked
///         and no assembly, so it checks the verifier's hashing independently. Building all
///         1024 one-time keys takes about a million hashes, so only the leaves in `realLeaves`
///         are real keys; every other leaf of the tree is a fixed stand-in hash. A real leaf
///         signs and verifies exactly as in a full tree, since verification only sees its path.
contract OqaSigner {
    uint256 internal constant CHAINS = 67;
    uint256 internal constant HEIGHT = 10;
    uint256 internal constant LEAVES = 1024;

    bytes32 public immutable seed;
    bytes32 public immutable pubSeed;
    bytes32 public root;
    /// levels[level][index]; level 0 holds the leaves.
    mapping(uint256 => mapping(uint256 => bytes32)) internal _nodes;
    mapping(uint256 => bool) public isReal;

    constructor(bytes32 seed_, bytes32 pubSeed_, uint256[] memory realLeaves) {
        seed = seed_;
        pubSeed = pubSeed_;
        for (uint256 k; k < realLeaves.length; ++k) {
            isReal[realLeaves[k]] = true;
        }
        for (uint256 l; l < LEAVES; ++l) {
            _nodes[0][l] = isReal[l]
                ? leafHash(pubSeed_, l, publicKey(l))
                : keccak256(abi.encode("stand-in leaf", seed_, l));
        }
        for (uint256 level = 1; level <= HEIGHT; ++level) {
            for (uint256 index; index < LEAVES >> level; ++index) {
                _nodes[level][index] = nodeHash(
                    pubSeed_,
                    level,
                    index,
                    _nodes[level - 1][2 * index],
                    _nodes[level - 1][2 * index + 1]
                );
            }
        }
        root = _nodes[HEIGHT][0];
    }

    // ------------------------------------------------------------------ the scheme, plainly

    function sk(uint256 leaf, uint256 i) public view returns (bytes32) {
        return keccak256(abi.encodePacked(bytes6("OQA1sk"), seed, pubSeed, uint32(leaf), uint8(i)));
    }

    function f(bytes32 ps, bytes32 x, uint256 leaf, uint256 i, uint256 j)
        public
        pure
        returns (bytes32)
    {
        return
            keccak256(abi.encodePacked(bytes6("OQA1f_"), ps, uint32(leaf), uint8(i), uint8(j), x));
    }

    function chain(bytes32 ps, bytes32 x, uint256 leaf, uint256 i, uint256 from, uint256 steps)
        public
        pure
        returns (bytes32)
    {
        for (uint256 j = from; j < from + steps; ++j) {
            x = f(ps, x, leaf, i, j);
        }
        return x;
    }

    function leafHash(bytes32 ps, uint256 leaf, bytes32[67] memory ends)
        public
        pure
        returns (bytes32)
    {
        bytes memory packed = abi.encodePacked(bytes6("OQA1pk"), ps, uint32(leaf));
        for (uint256 i; i < CHAINS; ++i) {
            packed = bytes.concat(packed, ends[i]);
        }
        return keccak256(packed);
    }

    function nodeHash(bytes32 ps, uint256 level, uint256 index, bytes32 left, bytes32 right)
        public
        pure
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(bytes6("OQA1nd"), ps, uint8(level), uint32(index), left, right)
        );
    }

    /// The 64 nibbles of `digest`, most significant first, then the 3-digit checksum.
    function digits(bytes32 digest) public pure returns (uint8[67] memory d) {
        uint256 checksum;
        for (uint256 b; b < 32; ++b) {
            uint8 byte_ = uint8(digest[b]);
            d[2 * b] = byte_ >> 4;
            d[2 * b + 1] = byte_ & 15;
            checksum += 30 - d[2 * b] - d[2 * b + 1];
        }
        d[64] = uint8(checksum / 256);
        d[65] = uint8((checksum / 16) % 16);
        d[66] = uint8(checksum % 16);
    }

    function publicKey(uint256 leaf) public view returns (bytes32[67] memory ends) {
        for (uint256 i; i < CHAINS; ++i) {
            ends[i] = chain(pubSeed, sk(leaf, i), leaf, i, 0, 15);
        }
    }

    // ------------------------------------------------------------------ signing

    function authPath(uint256 leaf) public view returns (bytes32[10] memory path) {
        for (uint256 level; level < HEIGHT; ++level) {
            path[level] = _nodes[level][(leaf >> level) ^ 1];
        }
    }

    function chains(uint256 leaf, bytes32 digest) public view returns (bytes32[67] memory sig) {
        require(isReal[leaf], "not a real leaf");
        uint8[67] memory d = digits(digest);
        for (uint256 i; i < CHAINS; ++i) {
            sig[i] = chain(pubSeed, sk(leaf, i), leaf, i, 0, d[i]);
        }
    }

    /// pqSig = abi.encode(uint32 leaf, bytes32[67] sig, bytes32[10] authPath).
    function sign(uint256 leaf, bytes32 digest) public view returns (bytes memory) {
        return abi.encode(uint32(leaf), chains(leaf, digest), authPath(leaf));
    }

    /// The root a signature leads to, computed plainly.
    function rootFrom(
        bytes32 ps,
        uint256 leaf,
        bytes32 digest,
        bytes32[67] memory sig,
        bytes32[10] memory path
    ) public pure returns (bytes32 node) {
        uint8[67] memory d = digits(digest);
        bytes32[67] memory ends;
        for (uint256 i; i < CHAINS; ++i) {
            ends[i] = chain(ps, sig[i], leaf, i, d[i], 15 - d[i]);
        }
        node = leafHash(ps, leaf, ends);
        uint256 index = leaf;
        for (uint256 level; level < HEIGHT; ++level) {
            node = index % 2 == 0
                ? nodeHash(ps, level + 1, index / 2, node, path[level])
                : nodeHash(ps, level + 1, index / 2, path[level], node);
            index /= 2;
        }
    }
}
