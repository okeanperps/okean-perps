// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @title IRuneToken
/// @notice The token of one rune: 18 decimals, minted only by the rune launcher that deployed
///         it, and only until the rune is sealed. Once sealed its supply is fixed for good and
///         nobody holds any power over it.
interface IRuneToken is IERC20Metadata {
    error ZeroAddress();
    error NotLauncher(address caller);
    error AlreadySealed();
    error PoolAlreadyBound(address pool);
    error PoolNotOpenYet(address pool);
    error NotSealedYet();

    /// @notice Tokens to `to`. Launcher only, before the seal.
    function mint(address to, uint256 amount) external;

    /// @notice Burns `amount` of `from`'s tokens. Launcher only, before the seal; the launcher
    ///         burns only a refunding holder's own tokens.
    function burn(address from, uint256 amount) external;

    /// @notice Records the rune's pool. Before the seal, only the launcher's own mints reach
    ///         it. Launcher only, once.
    function bindPool(address pool_) external;

    /// @notice Ends the launcher's mint and burn rights and opens the pool. Launcher only, once.
    function seal() external;

    /// @notice The launcher that deployed this token.
    function launcher() external view returns (address);

    /// @notice The market factory whose pool registration waits for the seal.
    function marketFactory() external view returns (address);

    /// @notice The rune's Uniswap v3 pool; zero before it is bound.
    function pool() external view returns (address);

    /// @notice Whether the rune is sealed: supply fixed, pool open to everyone.
    function isSealed() external view returns (bool);
}
