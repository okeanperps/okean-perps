// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice Test pool for market launches. Records a path of ticks and in-range liquidity and
///         answers observe() like a concentrated liquidity pool: cumulative tick and
///         cumulative seconds per liquidity over time, with an oldest readable time standing
///         in for the pool's history limit. Also answers factory(), fee() and the
///         observation-cardinality call.
/// @dev slot0() and liquidity() always revert, so any test passes only if spot is never read.
contract MockLaunchPool {
    struct Observation {
        uint32 time;
        int56 tickCumulative;
        uint160 secondsPerLiquidityX128;
        int24 tick;
        uint128 liquidity;
    }

    address public immutable token0;
    address public immutable token1;
    address public immutable factory;
    uint24 public immutable fee;
    bool public observeFails;
    uint32 public oldest;
    uint16 public cardinalityNext;

    Observation[] internal observations;

    /// @notice Tick table: spacing, one bit per spaced tick holding a boundary, and each
    ///         boundary's net liquidity, laid out as the pool lays them out. Empty by default:
    ///         the in-range liquidity holds well beyond 2% either side.
    int24 public tickSpacing = 60;
    bool public ticksFail;
    mapping(int16 word => uint256 bits) public tickBitmap;
    mapping(int24 tick => int128 net) internal _net;

    constructor(
        address token0_,
        address token1_,
        address factory_,
        uint24 fee_,
        int24 tick,
        uint128 liquidity_
    ) {
        token0 = token0_;
        token1 = token1_;
        factory = factory_;
        fee = fee_;
        oldest = uint32(block.timestamp);
        observations.push(Observation(uint32(block.timestamp), 0, 0, tick, liquidity_));
    }

    /// @notice Sets the tick that holds from now on.
    function setTick(int24 tick) external {
        _checkpoint().tick = tick;
    }

    /// @notice Sets the in-range liquidity that holds from now on.
    function setLiquidity(uint128 liquidity_) external {
        _checkpoint().liquidity = liquidity_;
    }

    /// @notice Times before `time` can no longer be read, as when the pool's history is short.
    function setOldest(uint32 time) external {
        oldest = time;
    }

    function setObserveFails(bool fails) external {
        observeFails = fails;
    }

    function setTickSpacing(int24 spacing) external {
        tickSpacing = spacing;
    }

    function setTicksFail(bool fails) external {
        ticksFail = fails;
    }

    /// @notice Sets the net liquidity added when the price crosses `tick` upwards; zero
    ///         clears the boundary. `tick` must sit on the spacing.
    function setTickNet(int24 tick, int128 net) external {
        require(tick % tickSpacing == 0, "unspaced tick");
        int24 compressed = tick / tickSpacing;
        int16 word = int16(compressed >> 8);
        uint256 bit = uint256(1) << (uint24(compressed) & 0xff);
        if (net == 0) tickBitmap[word] &= ~bit;
        else tickBitmap[word] |= bit;
        _net[tick] = net;
    }

    function ticks(int24 tick)
        external
        view
        returns (uint128, int128 net, uint256, uint256, int56, uint160, uint32, bool)
    {
        require(!ticksFail, "ticks failed");
        net = _net[tick];
        uint128 gross = uint128(net < 0 ? uint256(-int256(net)) : uint256(int256(net)));
        return (gross, net, 0, 0, 0, 0, 0, net != 0);
    }

    function increaseObservationCardinalityNext(uint16 next) external {
        if (next > cardinalityNext) cardinalityNext = next;
    }

    function currentTick() external view returns (int24) {
        return observations[observations.length - 1].tick;
    }

    function currentLiquidity() external view returns (uint128) {
        return observations[observations.length - 1].liquidity;
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityX128s)
    {
        require(!observeFails, "observe failed");
        tickCumulatives = new int56[](secondsAgos.length);
        secondsPerLiquidityX128s = new uint160[](secondsAgos.length);
        for (uint256 i; i < secondsAgos.length; ++i) {
            uint32 target = uint32(block.timestamp) - secondsAgos[i];
            require(target >= oldest && target >= observations[0].time, "OLD");
            (tickCumulatives[i], secondsPerLiquidityX128s[i]) = _cumulativesAt(target);
        }
    }

    function slot0() external pure returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        revert("spot read");
    }

    function liquidity() external pure returns (uint128) {
        revert("spot read");
    }

    function _checkpoint() internal returns (Observation storage) {
        Observation storage last = observations[observations.length - 1];
        if (last.time == block.timestamp) return last;
        (int56 tc, uint160 spl) = _cumulativesAt(uint32(block.timestamp));
        observations.push(Observation(uint32(block.timestamp), tc, spl, last.tick, last.liquidity));
        return observations[observations.length - 1];
    }

    function _cumulativesAt(uint32 target) internal view returns (int56, uint160) {
        uint256 i = observations.length;
        while (i > 1 && observations[i - 1].time > target) {
            --i;
        }
        Observation memory o = observations[i - 1];
        uint32 dt = target - o.time;
        uint128 l = o.liquidity > 0 ? o.liquidity : 1;
        unchecked {
            return (
                o.tickCumulative + int56(o.tick) * int56(uint56(dt)),
                o.secondsPerLiquidityX128 + uint160((uint256(dt) << 128) / l)
            );
        }
    }
}
