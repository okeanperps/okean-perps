// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {MarketTiers} from "../market/MarketTiers.sol";

/// The market calls the creator makes.
interface IRuneMarketFees {
    function creatorFeesOwed() external view returns (uint256);

    function claimCreatorFees() external;
}

/// @title RuneMarketCreator
/// @notice The creator of one rune's market, deployed by the rune launcher when the market
///         opens. It launches the market on the Guarded tier with the rune's reserved stake and
///         then only ever passes the market's creator fees to the rune's etcher, when the
///         launcher asks on the etcher's behalf.
/// @dev The market pays creator fees to its creator, whoever calls the market's own
///      claimCreatorFees, so every fee lands here and belongs to this one rune. There is no
///      way to request or withdraw the creator stake, deposit more, or start a wind-down: the
///      stake stays in the market as its first-loss capital for good. No owner, no setter.
contract RuneMarketCreator {
    using SafeERC20 for IERC20;

    address internal immutable LAUNCHER;
    address internal immutable ETCHER;
    IERC20 internal immutable USDC;

    /// @notice The market this contract created; zero before.
    address public market;

    error ZeroAddress();
    error NotLauncher(address caller);
    error MarketAlreadyOpen(address market);

    modifier onlyLauncher() {
        if (msg.sender != LAUNCHER) revert NotLauncher(msg.sender);
        _;
    }

    /// @param etcher_ Who receives the market's creator fees.
    constructor(IERC20 usdc_, address etcher_) {
        if (address(usdc_) == address(0) || etcher_ == address(0)) revert ZeroAddress();
        LAUNCHER = msg.sender;
        ETCHER = etcher_;
        USDC = usdc_;
    }

    /// @notice Launches `pool`'s Guarded market with `stake` USDC, already sent here, as the
    ///         creator stake. Launcher only, once.
    function open(IMarketFactory factory, address pool, uint256 stake)
        external
        onlyLauncher
        returns (address market_, address adapter)
    {
        if (market != address(0)) revert MarketAlreadyOpen(market);
        USDC.forceApprove(address(factory), stake);
        // The market factory, which the launcher fixed, creates the market and returns it,
        // never zero; nothing it calls can reach this contract, which only the launcher drives.
        // slither-disable-start reentrancy-benign,reentrancy-no-eth,missing-zero-check
        // forge-lint: disable-next-line(reentrancy-no-eth)
        (market_, adapter) = factory.createMarket(pool, MarketTiers.Tier.Guarded, stake);
        market = market_;
        // slither-disable-end reentrancy-benign,reentrancy-no-eth,missing-zero-check
    }

    /// @notice Claims the market's creator fees, if any are owed, and sends everything this
    ///         contract holds to the etcher. Launcher only.
    /// @return amount What the etcher received.
    function forwardFees() external onlyLauncher returns (uint256 amount) {
        IRuneMarketFees m = IRuneMarketFees(market);
        if (m.creatorFeesOwed() > 0) m.claimCreatorFees();
        amount = USDC.balanceOf(address(this));
        if (amount > 0) USDC.safeTransfer(ETCHER, amount);
    }

    function launcher() external view returns (address) {
        return LAUNCHER;
    }

    function etcher() external view returns (address) {
        return ETCHER;
    }

    function usdc() external view returns (IERC20) {
        return USDC;
    }
}
