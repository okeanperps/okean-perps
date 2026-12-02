// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {TickMath} from "../../src/pricing/TickMath.sol";

/// @notice Symbolic proofs of the pool depth reading, run by Halmos (`check_` functions).
contract PoolDepthSymbolic is Test {
    /// A move that would leave the tick range, or a pool with no liquidity, costs nothing,
    /// so it can never lift a cap.
    function check_moveCostZeroOutsideTickRange(int24 tick, uint128 l) public pure {
        if (tick > TickMath.MAX_TICK - PoolDepth.MOVE_TICKS || tick < TickMath.MIN_TICK) {
            assert(PoolDepth.moveCost(tick, l, true) == 0);
        }
        if (tick < TickMath.MIN_TICK + PoolDepth.MOVE_TICKS || tick > TickMath.MAX_TICK) {
            assert(PoolDepth.moveCost(tick, l, false) == 0);
        }
        assert(PoolDepth.moveCost(tick, 0, true) == 0);
        assert(PoolDepth.moveCost(tick, 0, false) == 0);
    }

    /// The pool's cumulative may wrap: the reading depends only on the difference.
    function check_harmonicAcrossWrap(uint32 secs, uint160 start, uint160 delta) public pure {
        uint160 end;
        unchecked {
            end = start + delta;
        }
        assert(
            PoolDepth.harmonicLiquidity(secs, start, end)
                == PoolDepth.harmonicLiquidity(secs, 0, delta)
        );
    }
}
