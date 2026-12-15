// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {ElysiumChains} from "../src/config/ElysiumChains.sol";
import {RobinhoodChains} from "../src/config/RobinhoodChains.sol";

/// @title Deployments
/// @notice The testnet deployment files, the one place every off-chain part reads a testnet's
///         addresses from: deployments/99801.json for Elysium testnet and
///         deployments/46630.json for Robinhood Chain testnet. Their schema, and how the scripts
///         write and read them. They hold contract addresses and the deploy block only: no
///         account addresses, no tier numbers.
library Deployments {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Addresses {
        /// Block read before the first deploy transaction: indexers start here.
        uint256 deployBlock;
        address marketFactory;
        address marketDeployer;
        /// The test dollar token: TestUSDC on Elysium testnet, TestUSDG on Robinhood Chain
        /// testnet.
        address testUsdc;
        address testTokenLauncher;
        address uniswapV3Factory;
        address uniswapV3SwapRouter;
        /// The wrapped gas token: wrapped HYPE on Elysium testnet, wrapped ETH on Robinhood
        /// Chain testnet.
        address wrappedHype;
        /// The quantum account factory, deployed after the rest by DeployQuantumAccounts; zero
        /// until then, and left out of the file while zero.
        address quantumAccountFactory;
        /// The rune launcher, deployed after the rest by DeployRuneLauncher; zero until then,
        /// and left out of the file while zero.
        address runeLauncher;
    }

    error NotATestnet(uint256 chainId);
    error WrongChainInFile(uint256 chainId);

    /// @notice Whether `chainId` is a testnet these scripts deploy to.
    function isTestnet(uint256 chainId) internal pure returns (bool) {
        return
            chainId == ElysiumChains.TESTNET_CHAIN_ID || chainId == RobinhoodChains.TESTNET_CHAIN_ID;
    }

    /// @notice The file for `chainId`, relative to contracts/. The folder is tracked, so the
    ///         deploy only writes the file.
    function file(uint256 chainId) internal pure returns (string memory) {
        _checkTestnet(chainId);
        return string.concat("../deployments/", VM.toString(chainId), ".json");
    }

    /// @notice The key of the test dollar token under "contracts" on `chainId`.
    function testDollarKey(uint256 chainId) internal pure returns (string memory) {
        _checkTestnet(chainId);
        return chainId == ElysiumChains.TESTNET_CHAIN_ID ? "TestUSDC" : "TestUSDG";
    }

    /// @notice The key of the wrapped gas token under "external" on `chainId`.
    function wrappedGasKey(uint256 chainId) internal pure returns (string memory) {
        _checkTestnet(chainId);
        return chainId == ElysiumChains.TESTNET_CHAIN_ID ? "WrappedHYPE" : "WrappedETH";
    }

    /// @notice The file's JSON for `a`, on the current chain.
    function toJson(Addresses memory a) internal returns (string memory) {
        uint256 chainId = block.chainid;
        string memory c = "deployments.contracts";
        VM.serializeAddress(c, "MarketFactory", a.marketFactory);
        VM.serializeAddress(c, "MarketDeployer", a.marketDeployer);
        VM.serializeAddress(c, testDollarKey(chainId), a.testUsdc);
        if (a.quantumAccountFactory != address(0)) {
            VM.serializeAddress(c, "QuantumAccountFactory", a.quantumAccountFactory);
        }
        if (a.runeLauncher != address(0)) {
            VM.serializeAddress(c, "RuneLauncher", a.runeLauncher);
        }
        string memory contracts = VM.serializeAddress(c, "TestTokenLauncher", a.testTokenLauncher);

        string memory e = "deployments.external";
        VM.serializeAddress(e, "UniswapV3Factory", a.uniswapV3Factory);
        VM.serializeAddress(e, "UniswapV3SwapRouter", a.uniswapV3SwapRouter);
        string memory externals = VM.serializeAddress(e, wrappedGasKey(chainId), a.wrappedHype);

        string memory r = "deployments";
        VM.serializeUint(r, "chainId", chainId);
        VM.serializeUint(r, "deployBlock", a.deployBlock);
        VM.serializeString(r, "contracts", contracts);
        return VM.serializeString(r, "external", externals);
    }

    /// @notice Parses the file's JSON. Reverts unless it is for the current chain.
    function fromJson(string memory json) internal view returns (Addresses memory a) {
        uint256 chainId = VM.parseJsonUint(json, ".chainId");
        if (chainId != block.chainid) revert WrongChainInFile(chainId);
        a.deployBlock = VM.parseJsonUint(json, ".deployBlock");
        a.marketFactory = VM.parseJsonAddress(json, ".contracts.MarketFactory");
        a.marketDeployer = VM.parseJsonAddress(json, ".contracts.MarketDeployer");
        a.testUsdc = VM.parseJsonAddress(json, string.concat(".contracts.", testDollarKey(chainId)));
        a.testTokenLauncher = VM.parseJsonAddress(json, ".contracts.TestTokenLauncher");
        a.uniswapV3Factory = VM.parseJsonAddress(json, ".external.UniswapV3Factory");
        a.uniswapV3SwapRouter = VM.parseJsonAddress(json, ".external.UniswapV3SwapRouter");
        a.wrappedHype =
            VM.parseJsonAddress(json, string.concat(".external.", wrappedGasKey(chainId)));
        if (VM.keyExistsJson(json, ".contracts.QuantumAccountFactory")) {
            a.quantumAccountFactory = VM.parseJsonAddress(json, ".contracts.QuantumAccountFactory");
        }
        if (VM.keyExistsJson(json, ".contracts.RuneLauncher")) {
            a.runeLauncher = VM.parseJsonAddress(json, ".contracts.RuneLauncher");
        }
    }

    function write(Addresses memory a) internal {
        VM.writeJson(toJson(a), string.concat(VM.projectRoot(), "/", file(block.chainid)));
    }

    function read() internal view returns (Addresses memory) {
        return fromJson(VM.readFile(string.concat(VM.projectRoot(), "/", file(block.chainid))));
    }

    function _checkTestnet(uint256 chainId) private pure {
        if (!isTestnet(chainId)) revert NotATestnet(chainId);
    }
}
