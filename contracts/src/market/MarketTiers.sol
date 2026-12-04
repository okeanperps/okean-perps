// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title MarketTiers
/// @notice The preset risk tiers. A market is created with a tier, never with raw risk
///         numbers. Guarded is for younger, shallower pools: lower leverage, a higher
///         maintenance margin and a tighter circuit breaker. Standard needs an older, deeper
///         pool and allows more.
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
        /// How long the factory must watch a pool, after its registration, before launch.
        uint256 minPoolAge;
        /// USDC it must cost to move the pool's price 2% for a market to launch on it.
        uint256 minMoveCost;
        /// Open-interest cap as a share of the USDC it costs to move the pool's price 2%.
        uint256 openInterestShareBps;
        /// Largest move of the market's price per accepted update (the circuit breaker).
        uint256 moveCapBps;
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
                liquidationTargetBps: 2500,
                minPoolAge: 24 hours,
                minMoveCost: 10_000e6,
                openInterestShareBps: 2500,
                moveCapBps: 100
            });
        }
        return Params({
            maxLeverage: 5,
            maintenanceMarginBps: 1000,
            skewCapRatioBps: 10_000,
            maxFundingBpsPerHour: 10,
            maxSkewFeeBps: 50,
            minCreatorStake: 5000e6,
            liquidationTargetBps: 1500,
            minPoolAge: 7 days,
            minMoveCost: 50_000e6,
            openInterestShareBps: 5000,
            moveCapBps: 200
        });
    }
}
