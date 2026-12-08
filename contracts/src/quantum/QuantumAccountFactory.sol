// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {QuantumAccount} from "./QuantumAccount.sol";

/// @title QuantumAccountFactory
/// @notice Makes quantum accounts for one Okean market factory, each at an address fixed by its
///         settings (CREATE2). Anyone may create any account; the same settings always give the
///         same account. No owner, no admin, no upgrade, no pause.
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

    /// @notice Creates the account for these settings, or returns it if it already exists.
    ///         `root` and `pubSeed` are the tree's; `dailyCap` is what the everyday key may
    ///         deposit per UTC day. Reverts on a zero root.
    function createAccount(address everydayKey, bytes32 pubSeed, bytes32 root, uint256 dailyCap)
        external
        returns (address account)
    {
        bytes32 salt = _salt(everydayKey, pubSeed, root, dailyCap);
        account = Clones.predictDeterministicAddress(address(implementation), salt);
        if (account.code.length != 0) return account;
        Clones.cloneDeterministic(address(implementation), salt);
        QuantumAccount(payable(account)).initialize(everydayKey, pubSeed, root, dailyCap);
        // The only calls before it are to the new clone, whose code is ours.
        // forge-lint: disable-next-line(reentrancy-events)
        emit AccountCreated(account, everydayKey, pubSeed, root, dailyCap);
    }

    /// @notice The address createAccount gives for these settings.
    function predictAddress(address everydayKey, bytes32 pubSeed, bytes32 root, uint256 dailyCap)
        external
        view
        returns (address)
    {
        return Clones.predictDeterministicAddress(
            address(implementation), _salt(everydayKey, pubSeed, root, dailyCap)
        );
    }

    function _salt(address everydayKey, bytes32 pubSeed, bytes32 root, uint256 dailyCap)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(everydayKey, pubSeed, root, dailyCap));
    }
}
