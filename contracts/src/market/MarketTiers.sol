// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title MarketTiers
/// @notice The preset risk tiers. A market is created with a tier, never with raw risk
///         numbers. Starting values for Elysium testnet, to be tuned before mainnet.
library MarketTiers {
    enum Tier {
        Guarded,
        Standard
    }

    struct Params {
        /// Largest leverage, as a whole multiple, for the thin side or an empty book.
        uint256 maxLeverage;
        /// Maintenance margin as a share of position notional.
        uint256 maintenanceMarginBps;
        /// Skew cap as a share of the market's backing.
        uint256 skewCapRatioBps;
        /// Funding rate per hour, as a share of price, when skew is at its cap.
        uint256 maxFundingBpsPerHour;
        /// Skew fee, as a share of notional, for widening skew at its cap.
        uint256 maxSkewFeeBps;
        /// Creator's first-loss stake (USDC) the market needs before any position can open.
        uint256 minCreatorStake;
        /// Equity, as a share of notional, a partial liquidation restores: midway between
        /// maintenance and initial margin.
        uint256 liquidationTargetBps;
    }

    function params(Tier tier) internal pure returns (Params memory) {
        if (tier == Tier.Guarded) {
            return Params({
                maxLeverage: 3,
                maintenanceMarginBps: 1667,
                skewCapRatioBps: 5000,
                maxFundingBpsPerHour: 10,
                maxSkewFeeBps: 50,
                minCreatorStake: 2000e6,
                liquidationTargetBps: 2500
            });
        }
        return Params({
            maxLeverage: 5,
            maintenanceMarginBps: 1000,
            skewCapRatioBps: 10_000,
            maxFundingBpsPerHour: 10,
            maxSkewFeeBps: 50,
            minCreatorStake: 5000e6,
            liquidationTargetBps: 1500
        });
    }
}
