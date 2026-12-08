// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

/// @title IQuantumAccount
/// @notice A per-user wallet that trades on Okean Perps, where funds leave only with a
///         hash-based (post-quantum) OQA1 signature, checked on-chain against the account's
///         tree root. The everyday key, an ordinary account key, may only deposit, trade and
///         withdraw inside markets the account has allowed through execute (each one a market
///         of the configured market factory), with deposits capped per UTC day; whatever it
///         withdraws comes back to the account. The cap limits new deposits only: money already
///         in those markets can still be lost through trades made with the everyday key. No
///         owner, no admin, no upgrade, no pause.
///
///         Each signature uses the account's next one-time key (nextLeaf), which is then spent
///         for good, whether the call it signed succeeds or not. The last key of a tree, leaf
///         1023, may only sign a plain rotate, which installs a new tree and starts again at
///         leaf 0. A new tree takes a new public seed and a new root.
///
///         The account protects the funds it holds; the chain's own accounts, the everyday key
///         among them, still use ordinary elliptic-curve keys.
interface IQuantumAccount {
    error NotFactory(address caller);
    error AlreadyInitialized();
    error ZeroRoot();
    error WrongLeaf(uint256 expected, uint256 given);
    error TreeUsedUp();
    error LastLeafIsForRotate();
    error InvalidSignature();
    error NotEnoughGas();
    error RotateFailed();
    error InvalidRotate();
    error CallGasTooHigh(uint256 gas, uint256 max);
    error MarketNotAllowed(address market);
    error OnlySelf(address caller);
    error NotEverydayKey(address caller);
    error NotAMarket(address target);
    error CallNotAllowed(address target, bytes4 selector);
    error DailyCapExceeded(uint256 amount, uint256 left);

    /// One-time key `leaf` signed a call to `target`; `success` is the call's outcome. The key
    /// is spent either way.
    event Executed(uint256 indexed leaf, address indexed target, uint256 value, bool success);
    /// The everyday key called `selector` on `target`; `counted` went against the daily cap.
    event EverydayCall(address indexed target, bytes4 selector, uint256 counted);
    event Rotated(bytes32 pubSeed, bytes32 root);
    event EverydayKeyChanged(address indexed everydayKey);
    event DailyCapChanged(uint256 dailyCap);
    event MarketAllowed(address indexed market);
    event MarketDisallowed(address indexed market);

    /// @notice Calls `target` with `value`, `data` and exactly `gas`, signed with one-time key
    ///         nextLeaf. The signed digest is keccak256(abi.encode(bytes32("OQA1msg"),
    ///         block.chainid, address(this), root, uint256 leaf, target, value, gas,
    ///         keccak256(data))), and `pqSig` is abi.encode(uint32 leaf, bytes32[67] sig,
    ///         bytes32[10] authPath). Anyone may submit it. Before the call, the transaction must
    ///         have at least gas * 64 / 63 + CALL_OVERHEAD left, or it reverts with NotEnoughGas
    ///         and the same signature can be sent again with more; so no submitter can starve
    ///         the call. A gas above MAX_CALL_GAS is refused with CallGasTooHigh before the
    ///         signature is checked. Once the call is made the key is spent, whether the call succeeds or
    ///         not. Leaf 1023 may only make a plain rotate on the account itself (no value,
    ///         exactly the rotate calldata, arguments rotate accepts, gas of at least
    ///         ROTATE_GAS); anything else is refused before the signature is checked.
    /// @return success Whether the call succeeded.
    /// @return result What the call returned, or its revert data, cut to MAX_RETURN bytes.
    function execute(
        address target,
        uint256 value,
        bytes calldata data,
        uint256 gas,
        bytes calldata pqSig
    ) external returns (bool success, bytes memory result);

    /// @notice One call by the everyday key into a market the account has allowed:
    ///         depositMargin, withdrawMargin, trade, close, settleFunding, depositLiquidity,
    ///         requestWithdrawal or withdrawLiquidity; or approve on the margin token with an
    ///         allowed market as spender. depositMargin and depositLiquidity count against the daily
    ///         cap; an approval may not exceed what is left of it today but does not count.
    ///         Reverts if the call does.
    function everyday(address target, bytes calldata data) external returns (bytes memory result);

    /// @notice Installs a new tree and starts again at leaf 0. Only through execute. Refuses a
    ///         zero root, and any root or public seed the account has ever had.
    function rotate(bytes32 newPubSeed, bytes32 newRoot) external;

    /// @notice Replaces the everyday key; zero leaves none. Only through execute.
    function setEverydayKey(address newEverydayKey) external;

    /// @notice Replaces the daily cap. Only through execute.
    function setDailyCap(uint256 newDailyCap) external;

    /// @notice Lets the everyday key use `market`, which must be a market of the configured
    ///         factory. Only through execute.
    function allowMarket(address market) external;

    /// @notice Stops the everyday key using `market`. Only through execute.
    function disallowMarket(address market) external;

    /// @notice Whether the everyday key may use `market`.
    function isMarketAllowed(address market) external view returns (bool);

    /// @notice Whether the account has ever had `root_`, the current one included.
    function hadRoot(bytes32 root_) external view returns (bool);

    /// @notice Whether the account has ever had `pubSeed_`, the current one included.
    function hadPubSeed(bytes32 pubSeed_) external view returns (bool);

    /// @notice The leaf the next signature must use.
    function nextLeaf() external view returns (uint256);

    function root() external view returns (bytes32);

    function pubSeed() external view returns (bytes32);

    function everydayKey() external view returns (address);

    /// @notice What the everyday key may deposit per UTC day, in margin token units.
    function dailyCap() external view returns (uint256);

    /// @notice What it has deposited so far this UTC day.
    function spentToday() external view returns (uint256);

    /// @notice The digest one-time key `leaf` signs for a call to `target` with `value`, `gas`
    ///         and `data` on this account, its current tree and this chain.
    function digest(uint256 leaf, address target, uint256 value, uint256 gas, bytes calldata data)
        external
        view
        returns (bytes32);

    /// @notice The market factory whose markets the account may allow.
    function marketFactory() external view returns (address);

    /// @notice The margin token of those markets.
    function marginToken() external view returns (address);
}
