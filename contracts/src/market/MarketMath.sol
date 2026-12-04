// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {SignedMath} from "@openzeppelin/contracts/utils/math/SignedMath.sol";

/// @title MarketMath
/// @notice Pure maths for the market engine. Sizes are whole tokens with 18 decimals, prices
///         are USDC per token with 18 decimals, amounts are native USDC units (6 decimals).
///         Every result rounds against the trader and in favour of the market.
library MarketMath {
    uint256 internal constant BPS = 10_000;
    /// @dev size (1e18) * price (1e18) / SCALE = USDC (1e6).
    uint256 internal constant SCALE = 1e30;

    /// @notice Trading fee split: 50% vault, 20% insurance, 20% treasury, 10% creator.
    uint256 internal constant FEE_INSURANCE_BPS = 2000;
    uint256 internal constant FEE_TREASURY_BPS = 2000;
    uint256 internal constant FEE_CREATOR_BPS = 1000;

    /// @notice Liquidation fee: 1% of the liquidated notional at the mark.
    uint256 internal constant LIQUIDATION_FEE_BPS = 100;
    /// @notice The caller's half of a liquidation fee is capped at 100 USDC; the rest goes to
    ///         insurance.
    uint256 internal constant LIQUIDATION_BOUNTY_CAP = 100e6;
    /// @notice Most paid from insurance, when it holds it, to whoever liquidates an account
    ///         whose margin cannot pay a fee: 5 USDC, or the liquidation fee that was due (1%
    ///         of the closed notional at the mark) when that is lower.
    uint256 internal constant UNDERWATER_BOUNTY = 5e6;

    /// @notice USDC value of `absSize` tokens at `price`.
    function notional(uint256 absSize, uint256 price, Math.Rounding rounding)
        internal
        pure
        returns (uint256)
    {
        return Math.mulDiv(absSize, price, SCALE, rounding);
    }

    /// @notice Profit (positive) or loss (negative) of closing `size` (signed by side) entered
    ///         at `entry` at `fill`. Gains round down, losses round up.
    function pnl(int256 size, uint256 entry, uint256 fill) internal pure returns (int256) {
        if (size == 0 || entry == fill) return 0;
        uint256 absSize = SignedMath.abs(size);
        bool gain = (size > 0) == (fill > entry);
        uint256 diff = fill > entry ? fill - entry : entry - fill;
        if (gain) return SafeCast.toInt256(Math.mulDiv(absSize, diff, SCALE));
        return -SafeCast.toInt256(Math.mulDiv(absSize, diff, SCALE, Math.Rounding.Ceil));
    }

    /// @notice Entry price after adding `addAbs` at `fill` to `oldAbs` entered at `oldEntry`.
    ///         Rounds up for a long and down for a short.
    function averageEntry(
        uint256 oldAbs,
        uint256 oldEntry,
        uint256 addAbs,
        uint256 fill,
        bool isLong
    ) internal pure returns (uint256) {
        uint256 total = oldAbs + addAbs;
        uint256 num = oldAbs * oldEntry + addAbs * fill;
        return isLong ? Math.ceilDiv(num, total) : num / total;
    }

    /// @notice Largest leverage, in basis points, for the crowded side at `skewNotional`:
    ///         `maxLeverage` with no skew, stepping down linearly to 1x at `skewCap`.
    ///         Rounded down.
    function maxLeverageBps(uint256 maxLeverage, uint256 skewNotional, uint256 skewCap)
        internal
        pure
        returns (uint256)
    {
        if (skewCap == 0 || skewNotional >= skewCap) return BPS;
        uint256 stepDown =
            Math.mulDiv((maxLeverage - 1) * BPS, skewNotional, skewCap, Math.Rounding.Ceil);
        return maxLeverage * BPS - stepDown;
    }

    /// @notice Margin needed for `notional` at `leverageBps`. Rounded up.
    function requiredMargin(uint256 notional_, uint256 leverageBps)
        internal
        pure
        returns (uint256)
    {
        return Math.mulDiv(notional_, BPS, leverageBps, Math.Rounding.Ceil);
    }

    /// @notice Fee for widening absolute skew from `fromAbs` to `toAbs` (USDC notional):
    ///         `maxFeeBps` times the average skew ratio over the move. Rounded up.
    ///         Zero when the skew does not widen.
    function skewFee(uint256 fromAbs, uint256 toAbs, uint256 skewCap, uint256 maxFeeBps)
        internal
        pure
        returns (uint256)
    {
        if (toAbs <= fromAbs || skewCap == 0) return 0;
        // maxFee * (to^2 - from^2) / (2 * cap * BPS)
        return Math.mulDiv(
            toAbs - fromAbs, (toAbs + fromAbs) * maxFeeBps, 2 * skewCap * BPS, Math.Rounding.Ceil
        );
    }

    /// @notice Funding index change per token (USDC with 18 decimals) over `dt` seconds:
    ///         `mark * maxRate * min(skew, cap) / cap`, prorated per hour. Rounded down; the
    ///         same value is applied to both sides, so rounding here cannot break zero-sum.
    function fundingIndexDelta(
        uint256 mark,
        uint256 maxFundingBpsPerHour,
        uint256 dt,
        uint256 skewNotional,
        uint256 skewCap
    ) internal pure returns (uint256) {
        if (skewCap == 0 || dt == 0 || skewNotional == 0) return 0;
        uint256 ratioNum = Math.min(skewNotional, skewCap);
        return Math.mulDiv(mark * maxFundingBpsPerHour * dt, ratioNum, BPS * 1 hours * skewCap);
    }

    /// @notice Funding a position of `absSize` owes for an index move of `indexDelta`.
    ///         Positive: the trader pays, rounded up. Negative: the trader receives, rounded
    ///         down.
    function fundingOwed(uint256 absSize, int256 indexDelta) internal pure returns (int256) {
        uint256 d = SignedMath.abs(indexDelta);
        if (indexDelta >= 0) {
            return SafeCast.toInt256(Math.mulDiv(absSize, d, SCALE, Math.Rounding.Ceil));
        }
        return -SafeCast.toInt256(Math.mulDiv(absSize, d, SCALE));
    }

    /// @notice Trading fee on `absSize` at `fill`. Rounded up.
    function tradingFee(uint256 absSize, uint256 fill, uint256 feeBps)
        internal
        pure
        returns (uint256)
    {
        return Math.mulDiv(absSize, fill * feeBps, SCALE * BPS, Math.Rounding.Ceil);
    }

    /// @notice Splits a trading fee. Insurance takes its 20% only up to `insuranceRoom` (what
    ///         it lacks to reach its target); the rest of its share and all rounding dust go to
    ///         the vault, so the parts always sum to `fee`.
    function splitTradingFee(uint256 fee, uint256 insuranceRoom)
        internal
        pure
        returns (uint256 toVault, uint256 toInsurance, uint256 toTreasury, uint256 toCreator)
    {
        toInsurance = Math.min(Math.mulDiv(fee, FEE_INSURANCE_BPS, BPS), insuranceRoom);
        toTreasury = Math.mulDiv(fee, FEE_TREASURY_BPS, BPS);
        toCreator = Math.mulDiv(fee, FEE_CREATOR_BPS, BPS);
        toVault = fee - toInsurance - toTreasury - toCreator;
    }

    /// @notice What a winner owed `owed` is paid when `backing` can pay winners whose total
    ///         claims are `claims`: in full while claims are backed, otherwise scaled by
    ///         backing / claims (rounded down), and never more than the backing itself.
    function haircutPayout(uint256 owed, uint256 backing, uint256 claims)
        internal
        pure
        returns (uint256)
    {
        if (claims <= backing) return Math.min(owed, backing);
        return Math.min(Math.mulDiv(owed, backing, claims), backing);
    }

    /// @notice Notional to cut from a position of `notional_` with `equity`, so what is left
    ///         holds `targetBps` of its notional after paying `costBps` on the cut (fee plus
    ///         fill below the mark): the smallest `x` with
    ///         `equity - cost * x >= target * (notional_ - x)`, rounded up. Returns the whole
    ///         `notional_` when equity is gone, when cutting costs as much as it frees, or when
    ///         no partial cut is enough.
    function liquidationCut(int256 equity, uint256 notional_, uint256 targetBps, uint256 costBps)
        internal
        pure
        returns (uint256)
    {
        if (equity <= 0) return notional_;
        uint256 held = SafeCast.toUint256(equity) * BPS;
        uint256 required = targetBps * notional_;
        if (held >= required) return 0;
        if (targetBps <= costBps) return notional_;
        return Math.min(Math.ceilDiv(required - held, targetBps - costBps), notional_);
    }

    /// @notice Liquidation fee on `notional_`. Rounded up.
    function liquidationFee(uint256 notional_) internal pure returns (uint256) {
        return Math.mulDiv(notional_, LIQUIDATION_FEE_BPS, BPS, Math.Rounding.Ceil);
    }

    /// @notice Splits a liquidation fee: half to the caller, capped, and the rest (with the odd
    ///         unit) to insurance.
    function splitLiquidationFee(uint256 fee)
        internal
        pure
        returns (uint256 bounty, uint256 toInsurance)
    {
        bounty = Math.min(fee / 2, LIQUIDATION_BOUNTY_CAP);
        toInsurance = fee - bounty;
    }

    /// @notice Distance of `fill` from `mark`, in basis points of the mark. Rounded up.
    function slippageBps(uint256 mark, uint256 fill) internal pure returns (uint256) {
        uint256 diff = mark > fill ? mark - fill : fill - mark;
        return Math.mulDiv(diff, BPS, mark, Math.Rounding.Ceil);
    }
}
