// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// @title UniswapV3Artifacts
/// @notice The official, unmodified Uniswap contracts the testnet deployment uses, read from
///         their pinned npm packages (contracts/package-lock.json):
///         - UniswapV3Factory from Uniswap's v3-core package 1.0.0, which fixes every pool's
///           code;
///         - SwapRouter from Uniswap's v3-periphery package 1.0.0;
///         - WETH9 from Uniswap's v2-periphery package 1.1.0-beta.0, used as wrapped HYPE.
///         Nothing is recompiled: each contract is deployed from the package's own build
///         output, and the creation code is pinned here by hash, so a changed package is
///         refused. Deployed code is checked against the package's runtime code.
library UniswapV3Artifacts {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FACTORY_ARTIFACT =
        "node_modules/@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
    string internal constant POOL_ARTIFACT =
        "node_modules/@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json";
    string internal constant ROUTER_ARTIFACT =
        "node_modules/@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";
    string internal constant WETH9_ARTIFACT = "node_modules/@uniswap/v2-periphery/build/WETH9.json";

    /// keccak256 of each package's creation code.
    bytes32 internal constant FACTORY_CREATION_HASH =
        0xa9cb11ffa1b1bf9a9a2b70b66f6a22db3e8328b37ec44e6ce602749081efdb6d;
    bytes32 internal constant ROUTER_CREATION_HASH =
        0x4ab2bb678b8aa5c9267d00ec2ac6e6603909f2a6c9e8c59daaaf5f4af1ba6710;
    bytes32 internal constant WETH9_CREATION_HASH =
        0xe6818d3e452d5d03c7fabb0e72a91ecc8e57af4a3fcabe601b24005ed7475a46;

    /// keccak256 of the pool's creation code: the init code hash every v3 pool address is
    /// derived from. The factory's runtime code embeds this creation code.
    bytes32 internal constant POOL_INIT_CODE_HASH =
        0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54;

    /// How many times each constructor-set value appears in the runtime code: the factory's
    /// own address (its delegate-call guard); the router's factory and wrapped-native token.
    uint256 internal constant FACTORY_SELF_REFS = 1;
    uint256 internal constant ROUTER_FACTORY_REFS = 3;
    uint256 internal constant ROUTER_WETH9_REFS = 9;

    error ArtifactChanged(string artifact);
    error DeployFailed(string artifact);

    // ------------------------------------------------------------ creation code

    function factoryCreationCode() internal view returns (bytes memory code) {
        code = _hexField(FACTORY_ARTIFACT, ".bytecode");
        if (keccak256(code) != FACTORY_CREATION_HASH) revert ArtifactChanged(FACTORY_ARTIFACT);
    }

    function routerCreationCode() internal view returns (bytes memory code) {
        code = _hexField(ROUTER_ARTIFACT, ".bytecode");
        if (keccak256(code) != ROUTER_CREATION_HASH) revert ArtifactChanged(ROUTER_ARTIFACT);
    }

    function weth9CreationCode() internal view returns (bytes memory code) {
        code = _hexField(WETH9_ARTIFACT, ".evm.bytecode.object");
        if (keccak256(code) != WETH9_CREATION_HASH) revert ArtifactChanged(WETH9_ARTIFACT);
    }

    function poolCreationCode() internal view returns (bytes memory code) {
        code = _hexField(POOL_ARTIFACT, ".bytecode");
        if (keccak256(code) != POOL_INIT_CODE_HASH) revert ArtifactChanged(POOL_ARTIFACT);
    }

    // ------------------------------------------------------------------ deploys

    /// @dev Internal, so the creation runs from the calling script: under a broadcast it is
    ///      sent from the broadcasting account.
    function deployFactory() internal returns (address) {
        return _create(factoryCreationCode(), FACTORY_ARTIFACT);
    }

    function deployRouter(address factory, address weth9) internal returns (address) {
        return _create(
            abi.encodePacked(routerCreationCode(), abi.encode(factory, weth9)), ROUTER_ARTIFACT
        );
    }

    function deployWeth9() internal returns (address) {
        return _create(weth9CreationCode(), WETH9_ARTIFACT);
    }

    // ------------------------------------------------------------------- checks

    /// @notice Whether `factory` runs the package's UniswapV3Factory code exactly, with its
    ///         own address as its delegate-call guard.
    function isOfficialFactory(address factory) internal view returns (bool) {
        factoryCreationCode();
        bytes32[] memory values = new bytes32[](1);
        uint256[] memory counts = new uint256[](1);
        values[0] = _word(factory);
        counts[0] = FACTORY_SELF_REFS;
        return matchesRuntime(
            factory.code, _hexField(FACTORY_ARTIFACT, ".deployedBytecode"), values, counts
        );
    }

    /// @notice Whether `router` runs the package's SwapRouter code exactly, built with
    ///         `factory` and `weth9`.
    function isOfficialRouter(address router, address factory, address weth9)
        internal
        view
        returns (bool)
    {
        routerCreationCode();
        bytes32[] memory values = new bytes32[](2);
        uint256[] memory counts = new uint256[](2);
        (values[0], values[1]) = (_word(factory), _word(weth9));
        (counts[0], counts[1]) = (ROUTER_FACTORY_REFS, ROUTER_WETH9_REFS);
        return matchesRuntime(
            router.code, _hexField(ROUTER_ARTIFACT, ".deployedBytecode"), values, counts
        );
    }

    /// @notice Whether `weth9` runs the package's WETH9 code exactly.
    function isOfficialWeth9(address weth9) internal view returns (bool) {
        weth9CreationCode();
        bytes memory runtime = _hexField(WETH9_ARTIFACT, ".evm.deployedBytecode.object");
        return keccak256(weth9.code) == keccak256(runtime);
    }

    /// @notice The address `factory` deploys the pool of `tokenA` and `tokenB` at `fee` to.
    function poolAddress(address factory, address tokenA, address tokenB, uint24 fee)
        internal
        pure
        returns (address)
    {
        (address token0, address token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        bytes32 salt = keccak256(abi.encode(token0, token1, fee));
        return address(
            uint160(
                uint256(keccak256(abi.encodePacked(hex"ff", factory, salt, POOL_INIT_CODE_HASH)))
            )
        );
    }

    /// @notice Whether `live` is `artifact` with constructor-set values filled in: the same
    ///         length, and every byte that differs inside a 32-byte word that is all zero in
    ///         `artifact` and holds one of `values` in `live`, value `i` exactly `counts[i]`
    ///         times. The compiler leaves such words zero in its runtime output; the
    ///         constructor writes them.
    function matchesRuntime(
        bytes memory live,
        bytes memory artifact,
        bytes32[] memory values,
        uint256[] memory counts
    ) internal pure returns (bool) {
        uint256 n = artifact.length;
        if (live.length != n || n == 0) return false;
        uint256[] memory seen = new uint256[](values.length);
        uint256 i;
        while (i < n) {
            if (live[i] == artifact[i]) {
                ++i;
                continue;
            }
            uint256 next = _filledWord(live, artifact, i, values, seen);
            if (next == 0) return false;
            i = next;
        }
        for (uint256 v; v < values.length; ++v) {
            if (seen[v] != counts[v]) return false;
        }
        return true;
    }

    // ----------------------------------------------------------------- internals

    /// @dev For a difference at `i`: finds the word starting at most 31 bytes before it that
    ///      is zero in `artifact` and equals one of `values` in `live`, counts it, and returns
    ///      the index after it; zero when there is none.
    function _filledWord(
        bytes memory live,
        bytes memory artifact,
        uint256 i,
        bytes32[] memory values,
        uint256[] memory seen
    ) private pure returns (uint256) {
        uint256 n = artifact.length;
        for (uint256 back; back < 32 && back <= i; ++back) {
            uint256 start = i - back;
            if (start + 32 > n || _wordAt(artifact, start) != 0) continue;
            bytes32 w = _wordAt(live, start);
            for (uint256 v; v < values.length; ++v) {
                if (w == values[v]) {
                    ++seen[v];
                    return start + 32;
                }
            }
        }
        return 0;
    }

    function _wordAt(bytes memory b, uint256 start) private pure returns (bytes32 w) {
        assembly ("memory-safe") {
            w := mload(add(add(b, 0x20), start))
        }
    }

    function _word(address a) private pure returns (bytes32) {
        return bytes32(uint256(uint160(a)));
    }

    function _hexField(string memory artifact, string memory key)
        private
        view
        returns (bytes memory)
    {
        string memory json = VM.readFile(string.concat(VM.projectRoot(), "/", artifact));
        string memory hexCode = VM.parseJsonString(json, key);
        bytes memory raw = bytes(hexCode);
        if (raw.length < 2 || raw[0] != "0" || raw[1] != "x") {
            hexCode = string.concat("0x", hexCode);
        }
        return VM.parseBytes(hexCode);
    }

    function _create(bytes memory code, string memory artifact) private returns (address addr) {
        assembly ("memory-safe") {
            addr := create(0, add(code, 0x20), mload(code))
        }
        if (addr == address(0)) revert DeployFailed(artifact);
    }
}
