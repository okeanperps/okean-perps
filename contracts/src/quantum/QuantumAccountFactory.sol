// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {QuantumAccount} from "./QuantumAccount.sol";

/// @title QuantumAccountFactory
/// @notice Makes quantum accounts for one Okean market factory, each at an address fixed by its
///         key tree alone (CREATE2 over pubSeed and root), so a tree backs exactly one account
///         per factory. Anyone may create any account. No owner, no admin, no upgrade, no pause.
contract QuantumAccountFactory {
    /// The account code every clone runs. Unusable itself.
    QuantumAccount public immutable implementation;
    /// The market factory whose markets the accounts' everyday keys may use.
    IMarketFactory public immutable marketFactory;

    error ZeroAddress();

    event AccountCreated(
        address indexed account,
        address indexed everydayKey,
        bytes32 pubSeed,
        bytes32 root,
        uint256 dailyCap
    );

    constructor(IMarketFactory marketFactory_) {
        if (address(marketFactory_) == address(0)) revert ZeroAddress();
        marketFactory = marketFactory_;
        implementation = new QuantumAccount(marketFactory_);
    }

    /// @notice Creates the account for the tree (`pubSeed`, `root`), or returns it unchanged if
    ///         it already exists, whatever `everydayKey` and `dailyCap` this call asks for.
    ///         `dailyCap` is what the everyday key may deposit per UTC day. Both can be changed
    ///         later through execute, and a new account allows no market. Reverts on a zero
    ///         root.
    function createAccount(address everydayKey, bytes32 pubSeed, bytes32 root, uint256 dailyCap)
        external
        returns (address account)
    {
        bytes32 salt = _salt(pubSeed, root);
        account = Clones.predictDeterministicAddress(address(implementation), salt);
        if (account.code.length != 0) return account;
        account = Clones.cloneDeterministic(address(implementation), salt);
        QuantumAccount(payable(account)).initialize(everydayKey, pubSeed, root, dailyCap);
        // The only calls before it are to the new clone, whose code is ours.
        // slither-disable-start reentrancy-events
        // forge-lint: disable-next-line(reentrancy-events)
        emit AccountCreated(account, everydayKey, pubSeed, root, dailyCap);
        // slither-disable-end reentrancy-events
    }

    /// @notice The address of the account for the tree (`pubSeed`, `root`).
    function predictAddress(bytes32 pubSeed, bytes32 root) external view returns (address) {
        return Clones.predictDeterministicAddress(address(implementation), _salt(pubSeed, root));
    }

    function _salt(bytes32 pubSeed, bytes32 root) internal pure returns (bytes32) {
        return keccak256(abi.encode(pubSeed, root));
    }
}
