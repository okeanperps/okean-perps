// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {ElysiumChains} from "../src/config/ElysiumChains.sol";

/// @title Deployments
/// @notice deployments/99801.json, the one file every off-chain part reads the testnet
///         addresses from: its schema, and how the scripts write and read it. It holds contract
///         addresses and the deploy block only: no account addresses, no tier numbers.
library Deployments {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// Relative to contracts/. The folder is tracked, so the deploy only writes the file.
    string internal constant FILE = "../deployments/99801.json";

    struct Addresses {
        /// Block read before the first deploy transaction: indexers start here.
        uint256 deployBlock;
        address marketFactory;
        address marketDeployer;
        address testUsdc;
        address testTokenLauncher;
        address uniswapV3Factory;
        address uniswapV3SwapRouter;
        address wrappedHype;
    }

    error WrongChainInFile(uint256 chainId);

    /// @notice The file's JSON for `a`, on Elysium testnet.
    function toJson(Addresses memory a) internal returns (string memory) {
        string memory c = "deployments.contracts";
        VM.serializeAddress(c, "MarketFactory", a.marketFactory);
        VM.serializeAddress(c, "MarketDeployer", a.marketDeployer);
        VM.serializeAddress(c, "TestUSDC", a.testUsdc);
        string memory contracts = VM.serializeAddress(c, "TestTokenLauncher", a.testTokenLauncher);

        string memory e = "deployments.external";
        VM.serializeAddress(e, "UniswapV3Factory", a.uniswapV3Factory);
        VM.serializeAddress(e, "UniswapV3SwapRouter", a.uniswapV3SwapRouter);
        string memory externals = VM.serializeAddress(e, "WrappedHYPE", a.wrappedHype);

        string memory r = "deployments";
        VM.serializeUint(r, "chainId", ElysiumChains.TESTNET_CHAIN_ID);
        VM.serializeUint(r, "deployBlock", a.deployBlock);
        VM.serializeString(r, "contracts", contracts);
        return VM.serializeString(r, "external", externals);
    }

    /// @notice Parses the file's JSON. Reverts unless it is for Elysium testnet.
    function fromJson(string memory json) internal pure returns (Addresses memory a) {
        uint256 chainId = VM.parseJsonUint(json, ".chainId");
        if (chainId != ElysiumChains.TESTNET_CHAIN_ID) revert WrongChainInFile(chainId);
        a.deployBlock = VM.parseJsonUint(json, ".deployBlock");
        a.marketFactory = VM.parseJsonAddress(json, ".contracts.MarketFactory");
        a.marketDeployer = VM.parseJsonAddress(json, ".contracts.MarketDeployer");
        a.testUsdc = VM.parseJsonAddress(json, ".contracts.TestUSDC");
        a.testTokenLauncher = VM.parseJsonAddress(json, ".contracts.TestTokenLauncher");
        a.uniswapV3Factory = VM.parseJsonAddress(json, ".external.UniswapV3Factory");
        a.uniswapV3SwapRouter = VM.parseJsonAddress(json, ".external.UniswapV3SwapRouter");
        a.wrappedHype = VM.parseJsonAddress(json, ".external.WrappedHYPE");
    }

    function write(Addresses memory a) internal {
        VM.writeJson(toJson(a), string.concat(VM.projectRoot(), "/", FILE));
    }

    function read() internal view returns (Addresses memory) {
        return fromJson(VM.readFile(string.concat(VM.projectRoot(), "/", FILE)));
    }
}
