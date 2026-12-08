// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {IPerpMarket} from "../market/IPerpMarket.sol";
import {IMarketVault} from "../market/IMarketVault.sol";
import {IQuantumAccount} from "./IQuantumAccount.sol";
import {QuantumSignature} from "./QuantumSignature.sol";

/// @title QuantumAccount
/// @notice See IQuantumAccount. Each account is a minimal clone of one implementation, made by
///         QuantumAccountFactory and set up by it in the same transaction; the clone cannot be
///         changed or replaced. A market's vault is the market contract itself, so the everyday
///         key's targets are the markets the account has allowed and the margin token.
contract QuantumAccount is IQuantumAccount {
    /// The tag that starts every signed digest.
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 internal constant MESSAGE_TAG = bytes32("OQA1msg");
    uint256 internal constant LAST_LEAF = QuantumSignature.LEAVES - 1;
    /// Gas execute keeps for itself beyond the signed gas: the call's own cost (cold account,
    /// value transfer, new account) with room to spare. A transaction that leaves less reverts
    /// before the call, so the signed gas always reaches the target in full.
    uint256 public constant CALL_OVERHEAD = 40_000;
    /// Least signed gas for the last leaf's rotate, which needs well under a third of it.
    uint256 public constant ROTATE_GAS = 100_000;
    /// Most gas a signature may give its call. A larger amount could never fit a block, so
    /// its message could never land; execute refuses it before the signature is checked.
    uint256 public constant MAX_CALL_GAS = 10_000_000;
    /// Most bytes of a call's return data execute hands back.
    uint256 public constant MAX_RETURN = 1024;

    /// The factory that made this implementation: the only caller of initialize.
    address internal immutable FACTORY;
    IMarketFactory internal immutable MARKET_FACTORY;
    address internal immutable MARGIN_TOKEN;

    address internal _everydayKey;
    uint32 internal _nextLeaf;
    /// The UTC day (seconds / 1 day) _spent belongs to.
    uint64 internal _spentDay;
    bool internal _initialized;
    bytes32 internal _root;
    bytes32 internal _pubSeed;
    uint256 internal _dailyCap;
    uint256 internal _spent;
    mapping(address market => bool) internal _allowed;
    /// Every root and public seed the account has had: rotate never goes back to one.
    mapping(bytes32 root => bool) internal _usedRoot;
    mapping(bytes32 pubSeed => bool) internal _usedPubSeed;

    /// @dev Run once, for the implementation, which stays unusable: it is marked set up.
    constructor(IMarketFactory marketFactory_) {
        FACTORY = msg.sender;
        MARKET_FACTORY = marketFactory_;
        MARGIN_TOKEN = address(marketFactory_.usdc());
        _initialized = true;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf(msg.sender);
        _;
    }

    /// @notice Sets up a new clone. Only the factory, once, in the transaction that made it.
    ///         A zero everyday key is allowed: an account with no everyday access. The factory
    ///         emits AccountCreated with every setting.
    // forge-lint: disable-next-line(missing-zero-check)
    function initialize(address everydayKey_, bytes32 pubSeed_, bytes32 root_, uint256 dailyCap_)
        external
    {
        if (msg.sender != FACTORY) revert NotFactory(msg.sender);
        if (_initialized) revert AlreadyInitialized();
        if (root_ == bytes32(0)) revert ZeroRoot();
        _initialized = true;
        // Zero is allowed: an account with no everyday access.
        // slither-disable-start missing-zero-check
        // forge-lint: disable-next-line(missing-events-access-control)
        _everydayKey = everydayKey_;
        // slither-disable-end missing-zero-check
        _pubSeed = pubSeed_;
        _root = root_;
        _usedPubSeed[pubSeed_] = true;
        _usedRoot[root_] = true;
        _dailyCap = dailyCap_;
        emit DailyCapChanged(dailyCap_);
    }

    receive() external payable {}

    // ------------------------------------------------------------------ signed calls

    /// @inheritdoc IQuantumAccount
    /// @dev Any target is the point of execute: the signature covers target, value and data.
    function execute(
        // forge-lint: disable-next-line(missing-zero-check)
        address target,
        uint256 value,
        bytes calldata data,
        uint256 gas,
        bytes calldata pqSig
    ) external returns (bool success, bytes memory result) {
        uint256 leaf = _checkSignature(target, value, data, gas, pqSig);
        bool last = leaf == LAST_LEAF;

        // Spent before the call, for good: a key never signs twice. leaf + 1 is at most 1024.
        // forge-lint: disable-next-line(unsafe-typecast)
        _nextLeaf = uint32(leaf + 1);
        // Copied first, so nothing between the check and the call costs more than the overhead.
        bytes memory callData = data;
        // The target gets exactly the signed gas, or the transaction reverts here and the same
        // signature can be sent again with more.
        if (gasleft() < gas * 64 / 63 + CALL_OVERHEAD) revert NotEnoughGas();
        success = _call(target, value, gas, callData);
        result = _returnData();
        // The last key must leave a new tree behind, or the account could never sign again.
        // Its rotate was checked to succeed before the signature, so this cannot happen.
        if (last && !success) revert RotateFailed();
        // The event carries the call's outcome, so it follows the call.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Executed(leaf, target, value, success);
    }

    /// @inheritdoc IQuantumAccount
    function rotate(bytes32 newPubSeed, bytes32 newRoot) external onlySelf {
        _checkRotate(newPubSeed, newRoot);
        _pubSeed = newPubSeed;
        _root = newRoot;
        _usedPubSeed[newPubSeed] = true;
        _usedRoot[newRoot] = true;
        _nextLeaf = 0;
        emit Rotated(newPubSeed, newRoot);
    }

    /// @inheritdoc IQuantumAccount
    /// @dev Zero is allowed: it removes everyday access.
    // forge-lint: disable-next-line(missing-zero-check)
    function setEverydayKey(address newEverydayKey) external onlySelf {
        // slither-disable-next-line missing-zero-check
        _everydayKey = newEverydayKey;
        emit EverydayKeyChanged(newEverydayKey);
    }

    /// @inheritdoc IQuantumAccount
    function setDailyCap(uint256 newDailyCap) external onlySelf {
        _dailyCap = newDailyCap;
        emit DailyCapChanged(newDailyCap);
    }

    /// @inheritdoc IQuantumAccount
    function allowMarket(address market) external onlySelf {
        if (MARKET_FACTORY.info(market).createdAt == 0) revert NotAMarket(market);
        _allowed[market] = true;
        emit MarketAllowed(market);
    }

    /// @inheritdoc IQuantumAccount
    function disallowMarket(address market) external onlySelf {
        _allowed[market] = false;
        emit MarketDisallowed(market);
    }

    // ------------------------------------------------------------------ everyday key

    /// @inheritdoc IQuantumAccount
    /// @dev target is checked below: an allowed market, or the margin token.
    // forge-lint: disable-next-line(missing-zero-check)
    function everyday(address target, bytes calldata data) external returns (bytes memory result) {
        if (msg.sender != _everydayKey) revert NotEverydayKey(msg.sender);
        if (data.length < 4) revert CallNotAllowed(target, bytes4(0));
        bytes4 selector = bytes4(data[:4]);
        uint256 counted = 0;
        if (target == MARGIN_TOKEN) {
            if (selector != IERC20.approve.selector || data.length != 68) {
                revert CallNotAllowed(target, selector);
            }
            (address spender, uint256 amount) = abi.decode(data[4:], (address, uint256));
            _requireAllowed(spender);
            uint256 left = _leftToday();
            if (amount > left) revert DailyCapExceeded(amount, left);
        } else {
            _requireAllowed(target);
            if (
                selector == IPerpMarket.depositMargin.selector
                    || selector == IMarketVault.depositLiquidity.selector
            ) {
                _requireLength(target, selector, data, 36);
                counted = abi.decode(data[4:], (uint256));
                _spend(counted);
            } else if (
                selector == IPerpMarket.withdrawMargin.selector
                    || selector == IPerpMarket.close.selector
                    || selector == IPerpMarket.settleFunding.selector
                    || selector == IMarketVault.requestWithdrawal.selector
            ) {
                _requireLength(target, selector, data, 36);
            } else if (selector == IPerpMarket.trade.selector) {
                _requireLength(target, selector, data, 68);
            } else if (selector == IMarketVault.withdrawLiquidity.selector) {
                _requireLength(target, selector, data, 4);
            } else {
                revert CallNotAllowed(target, selector);
            }
        }
        bool ok;
        // The target is an allowed market of the configured factory or the margin token, and the
        // selector and calldata length were checked above.
        // slither-disable-next-line low-level-calls
        (ok, result) = target.call(data);
        if (!ok) {
            // Passes the call's revert data on unchanged.
            // slither-disable-next-line assembly
            assembly ("memory-safe") {
                revert(add(result, 32), mload(result))
            }
        }
        // The event reports a call that succeeded, so it follows the call.
        // slither-disable-start reentrancy-events
        // forge-lint: disable-next-line(reentrancy-events)
        emit EverydayCall(target, selector, counted);
        // slither-disable-end reentrancy-events
    }

    // ------------------------------------------------------------------ views

    function nextLeaf() external view returns (uint256) {
        return _nextLeaf;
    }

    function root() external view returns (bytes32) {
        return _root;
    }

    function pubSeed() external view returns (bytes32) {
        return _pubSeed;
    }

    function everydayKey() external view returns (address) {
        return _everydayKey;
    }

    function dailyCap() external view returns (uint256) {
        return _dailyCap;
    }

    function spentToday() public view returns (uint256) {
        // Compares UTC day numbers, not timestamps: a validator's leeway moves the reset by
        // seconds at most, and the equality only tells whether _spent belongs to today.
        // slither-disable-start incorrect-equality,timestamp
        // forge-lint: disable-next-line(block-timestamp)
        return _spentDay == _today() ? _spent : 0;
        // slither-disable-end incorrect-equality,timestamp
    }

    /// @inheritdoc IQuantumAccount
    function isMarketAllowed(address market) external view returns (bool) {
        return _allowed[market];
    }

    /// @inheritdoc IQuantumAccount
    function hadRoot(bytes32 root_) external view returns (bool) {
        return _usedRoot[root_];
    }

    /// @inheritdoc IQuantumAccount
    function hadPubSeed(bytes32 pubSeed_) external view returns (bool) {
        return _usedPubSeed[pubSeed_];
    }

    /// @inheritdoc IQuantumAccount
    function digest(uint256 leaf, address target, uint256 value, uint256 gas, bytes calldata data)
        external
        view
        returns (bytes32)
    {
        return _digest(leaf, target, value, gas, data);
    }

    function marketFactory() external view returns (address) {
        return address(MARKET_FACTORY);
    }

    function marginToken() external view returns (address) {
        return MARGIN_TOKEN;
    }

    // ------------------------------------------------------------------ internals

    /// Checks pqSig signs this call with the next leaf, and the last leaf's rules, before any
    /// state changes. Returns the leaf.
    function _checkSignature(
        address target,
        uint256 value,
        bytes calldata data,
        uint256 gas,
        bytes calldata pqSig
    ) internal view returns (uint256 leaf) {
        leaf = _nextLeaf;
        if (leaf > LAST_LEAF) revert TreeUsedUp();
        if (pqSig.length != QuantumSignature.ENCODED_LENGTH) revert InvalidSignature();
        uint256 given = QuantumSignature.leafOf(pqSig);
        if (given != leaf) revert WrongLeaf(leaf, given);
        if (gas > MAX_CALL_GAS) revert CallGasTooHigh(gas, MAX_CALL_GAS);
        if (leaf == LAST_LEAF) _checkLastLeafCall(target, value, data, gas);
        bytes32 d = _digest(leaf, target, value, gas, data);
        if (!QuantumSignature.verify(_pubSeed, _root, leaf, d, pqSig)) revert InvalidSignature();
    }

    /// The last leaf may only make a plain rotate on this account, with nothing else in the
    /// call, arguments rotate accepts and enough gas, so it cannot fail.
    function _checkLastLeafCall(address target, uint256 value, bytes calldata data, uint256 gas)
        internal
        view
    {
        if (
            target != address(this) || value != 0 || data.length != 68
                || bytes4(data[:4]) != this.rotate.selector || gas < ROTATE_GAS
        ) revert LastLeafIsForRotate();
        (bytes32 newPubSeed, bytes32 newRoot) = abi.decode(data[4:], (bytes32, bytes32));
        _checkRotate(newPubSeed, newRoot);
    }

    /// A new tree: a non-zero root and a public seed the account has never had. Going back to
    /// a tree it had would make that tree's spent leaves valid again.
    function _checkRotate(bytes32 newPubSeed, bytes32 newRoot) internal view {
        if (newRoot == bytes32(0) || _usedRoot[newRoot] || _usedPubSeed[newPubSeed]) {
            revert InvalidRotate();
        }
    }

    function _digest(uint256 leaf, address target, uint256 value, uint256 gas, bytes calldata data)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                MESSAGE_TAG,
                block.chainid,
                address(this),
                _root,
                leaf,
                target,
                value,
                gas,
                keccak256(data)
            )
        );
    }

    /// The call, with exactly `gas`, copying nothing back yet.
    function _call(address target, uint256 value, uint256 callGas, bytes memory callData)
        internal
        returns (bool ok)
    {
        // A call that copies no return data, which Solidity's call always does in full.
        // slither-disable-next-line assembly
        assembly ("memory-safe") {
            ok := call(callGas, target, value, add(callData, 32), mload(callData), 0, 0)
        }
    }

    /// The last call's return data, cut to MAX_RETURN bytes, so a target cannot make execute
    /// run out of gas after the call by returning a flood of data.
    // Reads the size and copies a bounded part, which Solidity cannot do without copying all.
    // slither-disable-start assembly
    function _returnData() internal pure returns (bytes memory result) {
        uint256 length;
        assembly ("memory-safe") {
            length := returndatasize()
        }
        if (length > MAX_RETURN) length = MAX_RETURN;
        result = new bytes(length);
        assembly ("memory-safe") {
            returndatacopy(add(result, 32), 0, length)
        }
    }
    // slither-disable-end assembly

    function _requireAllowed(address market) internal view {
        if (!_allowed[market]) revert MarketNotAllowed(market);
    }

    function _requireLength(address target, bytes4 selector, bytes calldata data, uint256 length)
        internal
        pure
    {
        if (data.length != length) revert CallNotAllowed(target, selector);
    }

    /// The UTC day: the cap resets at 00:00 UTC. A validator's leeway on the timestamp moves
    /// the reset by seconds at most.
    function _today() internal view returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast,block-timestamp)
        return uint64(block.timestamp / 1 days);
    }

    function _leftToday() internal view returns (uint256) {
        uint256 spent = spentToday();
        return _dailyCap > spent ? _dailyCap - spent : 0;
    }

    function _spend(uint256 amount) internal {
        uint256 left = _leftToday();
        if (amount > left) revert DailyCapExceeded(amount, left);
        _spent = spentToday() + amount;
        _spentDay = _today();
    }
}
