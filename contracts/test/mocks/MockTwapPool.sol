// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice Test pool that records a tick path and answers observe() like a concentrated
///         liquidity pool: cumulative tick over time, oldest observation as its history limit.
/// @dev slot0() always reverts, so any test passes only if the adapter never reads spot.
contract MockTwapPool {
    struct Observation {
        uint32 time;
        int56 tickCumulative;
        int24 tick;
    }

    address public immutable token0;
    address public immutable token1;
    bool public observeFails;

    Observation[] internal observations;

    constructor(address token0_, address token1_, int24 tick) {
        token0 = token0_;
        token1 = token1_;
        observations.push(Observation(uint32(block.timestamp), 0, tick));
    }

    /// @notice Sets the tick that holds from now on.
    function setTick(int24 tick) external {
        Observation storage last = observations[observations.length - 1];
        if (last.time == block.timestamp) {
            last.tick = tick;
            return;
        }
        int56 cumulative = _cumulativeAt(uint32(block.timestamp));
        observations.push(Observation(uint32(block.timestamp), cumulative, tick));
    }

    function setObserveFails(bool fails) external {
        observeFails = fails;
    }

    function currentTick() external view returns (int24) {
        return observations[observations.length - 1].tick;
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidity)
    {
        require(!observeFails, "observe failed");
        tickCumulatives = new int56[](secondsAgos.length);
        secondsPerLiquidity = new uint160[](secondsAgos.length);
        for (uint256 i; i < secondsAgos.length; ++i) {
            uint32 target = uint32(block.timestamp) - secondsAgos[i];
            require(target >= observations[0].time, "OLD");
            tickCumulatives[i] = _cumulativeAt(target);
        }
    }

    function slot0() external pure returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        revert("spot read");
    }

    function _cumulativeAt(uint32 target) internal view returns (int56) {
        uint256 i = observations.length;
        while (i > 1 && observations[i - 1].time > target) {
            --i;
        }
        Observation memory o = observations[i - 1];
        return o.tickCumulative + int56(o.tick) * int56(uint56(target - o.time));
    }
}
