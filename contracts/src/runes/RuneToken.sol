// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IRuneToken} from "./IRuneToken.sol";

/// @title RuneToken
/// @notice The token of one rune. 18 decimals. Only the launcher that deployed it mints, for
///         paid mints, the pool seed and the etcher's premine, and only it burns, for refunds,
///         both only until the rune is sealed. The seal fixes the supply; after it the token has
///         no owner, minter or any other special address.
/// @dev Before the seal the rune's pool must stay empty of the token but for the launcher's
///      own seed, and must not be registered with the market factory: a pool watched while it
///      is empty never passes the factory's depth check. So, until the seal, the only transfers
///      into the pool are the launcher's mints, and decimals() reverts for the market factory,
///      whose registration reads it. Everyone else reads 18 throughout.
contract RuneToken is ERC20, IRuneToken {
    address internal immutable LAUNCHER;
    address internal immutable MARKET_FACTORY;

    /// @inheritdoc IRuneToken
    address public pool;
    /// @inheritdoc IRuneToken
    bool public isSealed;

    modifier onlyLauncher() {
        if (msg.sender != LAUNCHER) revert NotLauncher(msg.sender);
        _;
    }

    modifier beforeSeal() {
        if (isSealed) revert AlreadySealed();
        _;
    }

    /// @param name_ The rune's name, spacers included.
    /// @param marketFactory_ The market factory the rune's pool registers with at the seal.
    constructor(string memory name_, string memory symbol_, address marketFactory_)
        ERC20(name_, symbol_)
    {
        if (marketFactory_ == address(0)) revert ZeroAddress();
        LAUNCHER = msg.sender;
        MARKET_FACTORY = marketFactory_;
    }

    /// @inheritdoc IRuneToken
    function mint(address to, uint256 amount) external onlyLauncher beforeSeal {
        _mint(to, amount);
    }

    /// @inheritdoc IRuneToken
    function burn(address from, uint256 amount) external onlyLauncher beforeSeal {
        _burn(from, amount);
    }

    /// @inheritdoc IRuneToken
    function bindPool(address pool_) external onlyLauncher beforeSeal {
        if (pool_ == address(0)) revert ZeroAddress();
        if (pool != address(0)) revert PoolAlreadyBound(pool);
        pool = pool_;
    }

    /// @inheritdoc IRuneToken
    function seal() external onlyLauncher beforeSeal {
        isSealed = true;
    }

    /// @notice 18. Reverts for the market factory until the seal, so nobody can register the
    ///         rune's pool before the launcher seeds it.
    function decimals() public view override(ERC20, IERC20Metadata) returns (uint8) {
        if (!isSealed && msg.sender == MARKET_FACTORY) revert NotSealedYet();
        return 18;
    }

    /// @inheritdoc IRuneToken
    function launcher() external view returns (address) {
        return LAUNCHER;
    }

    /// @inheritdoc IRuneToken
    function marketFactory() external view returns (address) {
        return MARKET_FACTORY;
    }

    /// @dev Before the seal, the pool receives only the launcher's mints.
    function _update(address from, address to, uint256 value) internal override {
        if (!isSealed && to == pool && from != address(0) && to != address(0)) {
            revert PoolNotOpenYet(to);
        }
        super._update(from, to, value);
    }
}
