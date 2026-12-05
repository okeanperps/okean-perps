// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {RobinhoodMainnet} from "./RobinhoodMainnet.sol";

/// @title RobinhoodDeployments
/// @notice deployments/4663.json, the Robinhood Chain mainnet addresses: the Elysium mainnet
///         file's schema. It holds contract addresses and the deploy block only: no account
///         addresses, no tier numbers.
library RobinhoodDeployments {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// Relative to contracts/. The folder is tracked, so the deploy only writes the file.
    string internal constant FILE = "../deployments/4663.json";

    struct Addresses {
        /// Block read before the first deploy transaction: indexers start here.
        uint256 deployBlock;
        address marketFactory;
        address marketDeployer;
        address uniswapV3Factory;
    }

    error WrongChainInFile(uint256 chainId);

    /// @notice The file's JSON for `a`, on Robinhood Chain mainnet.
    function toJson(Addresses memory a) internal returns (string memory) {
        string memory c = "robinhood.contracts";
        VM.serializeAddress(c, "MarketFactory", a.marketFactory);
        string memory contracts = VM.serializeAddress(c, "MarketDeployer", a.marketDeployer);

        string memory externals =
            VM.serializeAddress("robinhood.external", "UniswapV3Factory", a.uniswapV3Factory);

        string memory r = "robinhood";
        VM.serializeUint(r, "chainId", RobinhoodMainnet.CHAIN_ID);
        VM.serializeUint(r, "deployBlock", a.deployBlock);
        VM.serializeString(r, "contracts", contracts);
        return VM.serializeString(r, "external", externals);
    }

    /// @notice Parses the file's JSON. Reverts unless it is for Robinhood Chain mainnet.
    function fromJson(string memory json) internal pure returns (Addresses memory a) {
        uint256 chainId = VM.parseJsonUint(json, ".chainId");
        if (chainId != RobinhoodMainnet.CHAIN_ID) revert WrongChainInFile(chainId);
        a.deployBlock = VM.parseJsonUint(json, ".deployBlock");
        a.marketFactory = VM.parseJsonAddress(json, ".contracts.MarketFactory");
        a.marketDeployer = VM.parseJsonAddress(json, ".contracts.MarketDeployer");
        a.uniswapV3Factory = VM.parseJsonAddress(json, ".external.UniswapV3Factory");
    }

    function write(Addresses memory a) internal {
        VM.writeJson(toJson(a), string.concat(VM.projectRoot(), "/", FILE));
    }

    function read() internal view returns (Addresses memory) {
        return fromJson(VM.readFile(string.concat(VM.projectRoot(), "/", FILE)));
    }
}
