// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CappedPriceAdapter} from "./CappedPriceAdapter.sol";
import {PoolBand} from "./PoolBand.sol";
import {PoolDepth} from "./PoolDepth.sol";
import {PricingConstants} from "./PricingConstants.sol";
import {TickPrice} from "./TickPrice.sol";
import {IUniswapV3PoolOracle} from "./interfaces/IUniswapV3PoolOracle.sol";
import {IUniswapV3PoolTicks} from "./interfaces/IUniswapV3PoolTicks.sol";

/// @title PoolTwapAdapter
/// @notice Prices one token from its pinned USDC pool on an Elysium DEX. The mark price is the
///         pool's 30-minute time-weighted average, capped per update; trades must sit within 2%
///         of the 5-minute average. Spot price is never read.
///
///         It also reports the open interest the pool's depth supports now: a share of the
///         USDC it costs to move the pool's price 2%, from the last 30 minutes' mean tick and
///         harmonic-mean liquidity, so liquidity pulled from the pool lowers the market's cap
///         within 30 minutes. Every update() call, accepted or not, also records that cost at
///         the thinner side within 2% of the price, up or down, from the pool's tick table, and
///         the cap uses the lowest record over the last 30 to 35 minutes. Liquidity pulled from
///         one side of the price lowers the cap at the next update() call; liquidity added for
///         the length of one transaction cannot raise it.
contract PoolTwapAdapter is CappedPriceAdapter {
    uint32 public constant MARK_WINDOW = PricingConstants.MARK_WINDOW;
    uint32 public constant ENTRY_WINDOW = PricingConstants.ENTRY_WINDOW;

    /// @notice Depth records are kept per 5-minute bucket: the lowest of that bucket's calls.
    uint256 public constant DEPTH_BUCKET = 5 minutes;
    /// @notice Buckets the cap looks back over: the current one and the six before it, so the
    ///         last 30 to 35 minutes, matching the mark window.
    uint256 public constant DEPTH_BUCKETS = 7;

    /// @dev Per bucket slot: the bucket number above bit 224, the lowest cost recorded below.
    uint256[7] internal _depthRecords;

    IUniswapV3PoolOracle internal immutable POOL;
    address internal immutable USDC;
    address internal immutable BASE_TOKEN;
    bool internal immutable BASE_IS_TOKEN0;
    uint8 internal immutable BASE_DECIMALS;
    uint8 internal immutable QUOTE_DECIMALS;
    uint256 internal immutable OPEN_INTEREST_SHARE_BPS;

    error ZeroAddress();
    error NotUsdcPool(address pool);
    error UnsupportedDecimals(uint8 decimals);
    error InsufficientHistory();
    error InvalidOpenInterestShare(uint256 shareBps);

    /// @param pool_ The pool to pin. It must pair the token with `usdc_` and hold at least
    ///        MARK_WINDOW of price history.
    /// @param usdc_ USDC on Elysium.
    /// @param moveCapBps_ Per-update move cap from the market's tier.
    /// @param openInterestShareBps_ Share of the cost to move the price 2% that open interest
    ///        may reach, from the market's tier; above zero and at most 100%.
    constructor(
        IUniswapV3PoolOracle pool_,
        address usdc_,
        uint256 moveCapBps_,
        uint256 openInterestShareBps_
    )
        CappedPriceAdapter(
            bytes32(uint256(uint160(address(pool_)))),
            moveCapBps_,
            PricingConstants.POOL_MIN_UPDATE_INTERVAL,
            PricingConstants.POOL_STALE_AFTER,
            PricingConstants.POOL_PAUSE_AFTER
        )
    {
        if (usdc_ == address(0)) revert ZeroAddress();
        if (openInterestShareBps_ == 0 || openInterestShareBps_ > BPS) {
            revert InvalidOpenInterestShare(openInterestShareBps_);
        }
        address token0 = pool_.token0();
        address token1 = pool_.token1();
        // Exactly one side must be USDC.
        if ((token0 == usdc_) == (token1 == usdc_)) revert NotUsdcPool(address(pool_));
        bool baseIsToken0 = token1 == usdc_;
        address base = baseIsToken0 ? token0 : token1;
        if (base == address(0)) revert ZeroAddress();
        uint8 baseDecimals = IERC20Metadata(base).decimals();
        uint8 quoteDecimals = IERC20Metadata(usdc_).decimals();
        if (baseDecimals > 18) revert UnsupportedDecimals(baseDecimals);
        if (quoteDecimals > 18) revert UnsupportedDecimals(quoteDecimals);

        POOL = pool_;
        USDC = usdc_;
        BASE_TOKEN = base;
        BASE_IS_TOKEN0 = baseIsToken0;
        BASE_DECIMALS = baseDecimals;
        QUOTE_DECIMALS = quoteDecimals;
        OPEN_INTEREST_SHARE_BPS = openInterestShareBps_;

        (bool ok, uint256 price) = _twap(MARK_WINDOW);
        if (!ok) revert InsufficientHistory();
        _seed(price, block.timestamp);
        _recordDepth();
    }

    /// @notice The pinned pool.
    function pool() external view returns (address) {
        return address(POOL);
    }

    /// @notice USDC on Elysium, the quote side of the pinned pool.
    function usdc() external view returns (address) {
        return USDC;
    }

    /// @notice The token this adapter prices.
    function baseToken() external view returns (address) {
        return BASE_TOKEN;
    }

    /// @notice Share of the cost to move the price 2% that open interest may reach.
    function openInterestShareBps() external view returns (uint256) {
        return OPEN_INTEREST_SHARE_BPS;
    }

    /// @notice The 5-minute average used as the entry refPrice. ok = false if unreadable.
    function entryTwap(bytes32 expectedSource) external view returns (bool ok, uint256 price) {
        _checkSource(expectedSource);
        return _twap(ENTRY_WINDOW);
    }

    /// @dev The entry reference is the 5-minute average.
    function _entryReference() internal view override returns (bool ok, uint256 price) {
        return _twap(ENTRY_WINDOW);
    }

    /// @notice The lowest cost to move the price 2% recorded over the last 30 to 35 minutes;
    ///         the most recent record when none falls in that window.
    function recordedMoveCost() public view returns (uint256 low) {
        uint256 current = block.timestamp / DEPTH_BUCKET;
        low = type(uint256).max;
        uint256 latestBucket = 0;
        uint256 latest = 0;
        for (uint256 i; i < DEPTH_BUCKETS; ++i) {
            uint256 packed = _depthRecords[i];
            // An empty slot: bucket numbers are never zero after 1970.
            // slither-disable-next-line incorrect-equality
            if (packed == 0) continue;
            uint256 bucket = packed >> 224;
            uint256 cost = uint224(packed);
            // Five-minute buckets; a few seconds of sequencer drift cannot matter.
            // slither-disable-next-line timestamp
            if (current - bucket < DEPTH_BUCKETS && cost < low) low = cost;
            if (bucket > latestBucket) (latestBucket, latest) = (bucket, cost);
        }
        if (low == type(uint256).max) low = latest;
    }

    /// @dev The share of the USDC it costs to move the price 2%: at the mark window's mean
    ///      tick and harmonic-mean liquidity now, and never above the lowest recent record.
    function _openInterestCap() internal view override returns (bool ok, uint256 cap) {
        (bool read, int24 tick, uint128 liquidity) = PoolDepth.read(POOL, MARK_WINDOW);
        if (!read) return (false, 0);
        // The priced token is token0 exactly when USDC is token1.
        uint256 cost =
            Math.min(PoolDepth.moveCost(tick, liquidity, BASE_IS_TOKEN0), recordedMoveCost());
        return (true, Math.mulDiv(cost, OPEN_INTEREST_SHARE_BPS, BPS));
    }

    /// @dev Every update() call records the depth.
    function _beforeUpdate() internal override {
        _recordDepth();
    }

    /// @dev Records the cost to move the price 2% at the thinner side within 2%, up or down,
    ///      into the current bucket, keeping the bucket's lowest. Anything unreadable records
    ///      zero. Never reverts.
    function _recordDepth() internal {
        uint256 cost = 0;
        (bool read, int24 tick, uint128 liquidity) = PoolDepth.read(POOL, MARK_WINDOW);
        if (read) {
            (bool bandOk, uint128 band) =
                PoolBand.bandLiquidity(IUniswapV3PoolTicks(address(POOL)), tick, liquidity);
            if (bandOk) cost = PoolDepth.moveCost(tick, band, BASE_IS_TOKEN0);
        }
        cost = Math.min(cost, type(uint224).max);
        uint256 bucket = block.timestamp / DEPTH_BUCKET;
        // A ring-buffer slot, not randomness.
        // slither-disable-next-line weak-prng
        uint256 i = bucket % DEPTH_BUCKETS;
        uint256 packed = _depthRecords[i];
        // Same five-minute bucket: keep its lowest record. Sequencer drift cannot matter.
        // slither-disable-next-line timestamp,incorrect-equality
        if (packed >> 224 == bucket && uint224(packed) <= cost) return;
        _depthRecords[i] = (bucket << 224) | cost;
    }

    function _read() internal view override returns (bool ok, uint256 price, uint256 priceTime) {
        (ok, price) = _twap(MARK_WINDOW);
        priceTime = block.timestamp;
    }

    /// @dev Average price over the last `window` seconds. ok = false when the pool cannot
    ///      answer for that window or the average tick prices to zero.
    function _twap(uint32 window) internal view returns (bool ok, uint256 price) {
        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = window;
        // Only the cumulative ticks are needed; the liquidity cumulatives are not used.
        // slither-disable-next-line unused-return
        try POOL.observe(secondsAgos) returns (int56[] memory cumulatives, uint160[] memory) {
            if (cumulatives.length != 2) return (false, 0);
            int56 delta;
            // Cumulatives may wrap, as in the pool itself; garbage lands outside the tick range.
            unchecked {
                delta = cumulatives[1] - cumulatives[0];
            }
            int56 span = int56(uint56(window));
            int56 avg = delta / span;
            // Round towards negative infinity, as the pool's own oracle math does.
            if (delta < 0 && delta % span != 0) --avg;
            if (avg < TickPrice.MIN_TICK || avg > TickPrice.MAX_TICK) return (false, 0);
            // forge-lint: disable-next-line(unsafe-typecast)
            int24 tick = int24(avg); // checked against the tick range above
            price = TickPrice.quotePrice(tick, BASE_IS_TOKEN0, BASE_DECIMALS, QUOTE_DECIMALS);
            return (price != 0, price);
        } catch {
            return (false, 0);
        }
    }
}
