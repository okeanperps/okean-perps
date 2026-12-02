// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MarketMath} from "../../src/market/MarketMath.sol";

/// @notice Symbolic proofs of the market maths, run by Halmos (`check_` functions). Every
///         input is symbolic over its whole type.
contract MarketMathSymbolic is Test {
    /// Closing at the entry price realizes nothing, on either side, at any size.
    function check_pnlZeroAtEntry(int96 size, uint96 entry) public pure {
        assert(MarketMath.pnl(size, entry, entry) == 0);
    }

    /// Narrowing the skew, or leaving it unchanged, never pays a skew fee.
    function check_skewFeeZeroUnlessWidening(uint128 from, uint128 to, uint128 cap, uint16 fee)
        public
        pure
    {
        vm.assume(to <= from);
        assert(MarketMath.skewFee(from, to, cap, fee) == 0);
    }

    /// A trading fee's parts sum to the fee exactly, and insurance never takes more than the
    /// room it has.
    function check_splitTradingFeeSumsExactly(uint128 fee, uint128 room) public pure {
        (uint256 v, uint256 i, uint256 t, uint256 c) = MarketMath.splitTradingFee(fee, room);
        assert(v + i + t + c == fee);
        assert(i <= room);
    }

    /// A liquidation fee's parts sum to the fee exactly; the caller gets at most half, and at
    /// most the cap.
    function check_splitLiquidationFee(uint128 fee) public pure {
        (uint256 bounty, uint256 toInsurance) = MarketMath.splitLiquidationFee(fee);
        assert(bounty + toInsurance == fee);
        assert(bounty <= fee / 2);
        assert(bounty <= MarketMath.LIQUIDATION_BOUNTY_CAP);
    }
}
