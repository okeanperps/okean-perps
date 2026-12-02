// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PerpMarket} from "../market/PerpMarket.sol";
import {MarketTiers} from "../market/MarketTiers.sol";
import {IPriceAdapter} from "../pricing/IPriceAdapter.sol";

/// @title MarketDeployer
/// @notice Holds the market's creation code for one market factory, which is too large to hold
///         it beside its own. Deploys markets and seeds their creator stake, for that factory
///         only. Markets record this contract as their deployer.
contract MarketDeployer {
    using SafeERC20 for IERC20;

    address internal immutable FACTORY;

    error ZeroFactory();
    error NotFactory(address caller);

    modifier onlyFactory() {
        if (msg.sender != FACTORY) revert NotFactory(msg.sender);
        _;
    }

    /// @param factory_ The one factory this deployer serves, fixed before it is deployed.
    constructor(address factory_) {
        if (factory_ == address(0)) revert ZeroFactory();
        FACTORY = factory_;
    }

    /// @notice The factory this deployer serves.
    function factory() external view returns (address) {
        return FACTORY;
    }

    /// @notice Deploys a market. Every argument comes from the factory's checks and presets.
    function deploy(
        IERC20 usdc,
        IPriceAdapter adapter,
        MarketTiers.Tier tier,
        uint256 maxOpenInterest,
        address creator,
        address treasury
    ) external onlyFactory returns (PerpMarket) {
        return new PerpMarket(usdc, adapter, tier, maxOpenInterest, creator, treasury);
    }

    /// @notice Credits `amount`, already sent here by the factory, as `market`'s creator stake.
    function seedStake(PerpMarket market, IERC20 usdc, uint256 amount) external onlyFactory {
        usdc.forceApprove(address(market), amount);
        market.seedCreatorStake(amount);
    }
}
