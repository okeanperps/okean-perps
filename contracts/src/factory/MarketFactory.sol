// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PerpMarket} from "../market/PerpMarket.sol";
import {MarketTiers} from "../market/MarketTiers.sol";
import {IPriceAdapter} from "../pricing/IPriceAdapter.sol";
import {PoolBand} from "../pricing/PoolBand.sol";
import {PoolDepth} from "../pricing/PoolDepth.sol";
import {PoolTwapAdapter} from "../pricing/PoolTwapAdapter.sol";
import {PricingConstants} from "../pricing/PricingConstants.sol";
import {IUniswapV3Factory} from "../pricing/interfaces/IUniswapV3Factory.sol";
import {IUniswapV3PoolLaunch} from "../pricing/interfaces/IUniswapV3PoolLaunch.sol";
import {IUniswapV3PoolOracle} from "../pricing/interfaces/IUniswapV3PoolOracle.sol";
import {IUniswapV3PoolTicks} from "../pricing/interfaces/IUniswapV3PoolTicks.sol";
import {IMarketFactory} from "./IMarketFactory.sol";
import {MarketDeployer} from "./MarketDeployer.sol";

/// @title MarketFactory
/// @notice Launches perpetual markets for tokens with a Uniswap v3 USDC pool on Elysium.
///
///         A pool is registered first; the factory records its cumulative readings and watches
///         it for the tier's age (Uniswap v3 pools do not record when they were created). Then
///         anyone may launch the one market that pool can have, on a preset tier, staking the
///         tier's minimum in the same transaction: the price adapter is deployed with the pool
///         pinned, then the market, with an open-interest cap set from the pool's depth. A
///         pool's market can be replaced only once it is inactive (stake below its tier's
///         minimum, no open interest), so a pool cannot be held by an empty market. Nobody
///         passes a risk number, and the factory has no owner, no admin and no setter.
/// @dev Depth uses time-weighted readings only: the mean tick over the last 30 minutes and the
///      lower of the harmonic-mean liquidity over the last 30 minutes and over the whole watch
///      period, so liquidity added just before launch barely counts. That liquidity is then
///      lowered to the thinner side within 2% of the mean tick, up or down, from the pool's
///      tick table, so a pool deep on one side of its price and empty on the other cannot pass:
///      the cost is the lower of pushing the price up 2% and pushing it down 2%.
contract MarketFactory is IMarketFactory, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    /// @notice History a pool must answer for: the 30-minute mark window.
    uint32 public constant HISTORY_WINDOW = PricingConstants.MARK_WINDOW;

    IERC20 internal immutable USDC;
    address internal immutable TREASURY;
    address internal immutable DEX_FACTORY;
    MarketDeployer internal immutable MARKET_DEPLOYER;

    mapping(address pool => Registration registration) internal _registrations;
    /// @inheritdoc IMarketFactory
    mapping(address pool => address market) public marketOf;
    mapping(address market => MarketInfo info) internal _info;
    address[] internal _markets;

    /// @param usdc_ USDC on Elysium, the margin of every market and the quote of every pool.
    /// @param treasury_ Fixed address passed to every market for the treasury's fee share.
    /// @param dexFactory_ The Elysium Uniswap v3 factory; only pools it deployed qualify.
    /// @param deployer_ Market deployer bound to this factory's address.
    constructor(IERC20 usdc_, address treasury_, address dexFactory_, MarketDeployer deployer_) {
        if (
            address(usdc_) == address(0) || treasury_ == address(0) || dexFactory_ == address(0)
                || address(deployer_) == address(0)
        ) revert ZeroAddress();
        if (deployer_.factory() != address(this)) revert DeployerNotBound(address(deployer_));
        USDC = usdc_;
        TREASURY = treasury_;
        DEX_FACTORY = dexFactory_;
        MARKET_DEPLOYER = deployer_;
    }

    // ------------------------------------------------------------ launches

    /// @inheritdoc IMarketFactory
    function registerPool(address pool, uint16 cardinalityNext) external nonReentrant {
        if (_registrations[pool].registeredAt != 0) revert AlreadyRegistered(pool);
        (address token, bool usdcIsToken1) = _checkPool(pool);
        (bool ok, int56 tickCumulative, uint160 secondsPerLiquidity) = _observeNow(pool);
        if (!ok) revert InsufficientHistory(pool);

        _registrations[pool] = Registration({
            registeredAt: uint64(block.timestamp),
            tickCumulative: tickCumulative,
            secondsPerLiquidityX128: secondsPerLiquidity,
            token: token,
            usdcIsToken1: usdcIsToken1
        });
        emit PoolRegistered(pool, token, block.timestamp);
        if (cardinalityNext > 0) {
            IUniswapV3PoolLaunch(pool).increaseObservationCardinalityNext(cardinalityNext);
        }
    }

    /// @inheritdoc IMarketFactory
    function createMarket(address pool, MarketTiers.Tier tier, uint256 stake)
        external
        nonReentrant
        returns (address market, address adapter)
    {
        MarketTiers.Params memory p = MarketTiers.params(tier);
        if (stake < p.minCreatorStake) revert StakeBelowMinimum(stake, p.minCreatorStake);
        address existing = marketOf[pool];
        if (existing != address(0) && !isInactive(existing)) {
            revert MarketExists(pool, existing);
        }
        _checkPool(pool);
        (uint256 cost, uint256 cap) = _launchCap(pool, p);
        // The cost comes from time-weighted pool readings; no timestamp is compared here.
        // slither-disable-next-line timestamp
        if (cost < p.minMoveCost) revert InsufficientDepth(cost, p.minMoveCost);
        address token = _registrations[pool].token;

        adapter = address(
            new PoolTwapAdapter(
                IUniswapV3PoolOracle(pool), address(USDC), p.moveCapBps, p.openInterestShareBps
            )
        );
        market = address(
            MARKET_DEPLOYER.deploy(USDC, IPriceAdapter(adapter), tier, cap, msg.sender, TREASURY)
        );

        // The new contracts are this factory's own; nothing they did can reach back in.
        // slither-disable-start reentrancy-no-eth,reentrancy-benign
        marketOf[pool] = market;
        _markets.push(market);
        _info[market] = MarketInfo({
            pool: pool,
            token: token,
            adapter: adapter,
            tier: tier,
            creator: msg.sender,
            maxOpenInterest: cap,
            createdAt: uint64(block.timestamp)
        });
        // slither-disable-end reentrancy-no-eth,reentrancy-benign
        if (existing != address(0)) emit MarketReplaced(pool, existing, market);
        emit MarketCreated(market, pool, msg.sender, adapter, token, tier, cap, stake);

        USDC.safeTransferFrom(msg.sender, address(MARKET_DEPLOYER), stake);
        MARKET_DEPLOYER.seedStake(PerpMarket(market), USDC, stake);
    }

    // --------------------------------------------------------------- views

    /// @inheritdoc IMarketFactory
    function preview(address pool, MarketTiers.Tier tier)
        external
        view
        returns (uint256 moveCost, uint256 maxOpenInterest)
    {
        return _launchCap(pool, MarketTiers.params(tier));
    }

    /// @inheritdoc IMarketFactory
    function tierParams(MarketTiers.Tier tier) external pure returns (MarketTiers.Params memory) {
        return MarketTiers.params(tier);
    }

    /// @inheritdoc IMarketFactory
    function registration(address pool) external view returns (Registration memory) {
        return _registrations[pool];
    }

    /// @inheritdoc IMarketFactory
    function isInactive(address market) public view returns (bool) {
        PerpMarket m = PerpMarket(market);
        return m.creatorStake() < m.minCreatorStake() && m.longSize() == 0 && m.shortSize() == 0;
    }

    /// @inheritdoc IMarketFactory
    function marketCount() external view returns (uint256) {
        return _markets.length;
    }

    /// @inheritdoc IMarketFactory
    function marketAt(uint256 index) external view returns (address) {
        return _markets[index];
    }

    /// @inheritdoc IMarketFactory
    function info(address market) external view returns (MarketInfo memory) {
        return _info[market];
    }

    /// @inheritdoc IMarketFactory
    function usdc() external view returns (IERC20) {
        return USDC;
    }

    /// @inheritdoc IMarketFactory
    function treasury() external view returns (address) {
        return TREASURY;
    }

    /// @inheritdoc IMarketFactory
    function dexFactory() external view returns (address) {
        return DEX_FACTORY;
    }

    function marketDeployer() external view returns (MarketDeployer) {
        return MARKET_DEPLOYER;
    }

    // ----------------------------------------------------------- internals

    /// @dev The pool must be one the DEX factory deployed, with USDC on exactly one side, a
    ///      token of at most 18 decimals on the other, and a tick spacing wide enough that the
    ///      2% band can never hold more boundaries than the depth read takes.
    function _checkPool(address pool) internal view returns (address token, bool usdcIsToken1) {
        if (pool.code.length == 0) revert NotGenuinePool(pool);
        IUniswapV3PoolLaunch p = IUniswapV3PoolLaunch(pool);
        if (p.factory() != DEX_FACTORY) revert NotGenuinePool(pool);
        address token0 = p.token0();
        address token1 = p.token1();
        if (IUniswapV3Factory(DEX_FACTORY).getPool(token0, token1, p.fee()) != pool) {
            revert NotGenuinePool(pool);
        }
        int24 spacing = IUniswapV3PoolTicks(pool).tickSpacing();
        if (spacing < PoolBand.MIN_TICK_SPACING) revert TickSpacingTooNarrow(spacing);
        address u = address(USDC);
        if ((token0 == u) == (token1 == u)) revert NotUsdcPool(pool);
        usdcIsToken1 = token1 == u;
        token = usdcIsToken1 ? token0 : token1;
        uint8 decimals = IERC20Metadata(token).decimals();
        if (decimals > 18) revert UnsupportedDecimals(decimals);
    }

    /// @dev Cost to move the pool's price 2% and the open-interest cap, after the registration,
    ///      age and history checks.
    function _launchCap(address pool, MarketTiers.Params memory p)
        internal
        view
        returns (uint256 cost, uint256 cap)
    {
        Registration memory r = _registrations[pool];
        // Zero means never registered: a registration always stores the current, non-zero time.
        // slither-disable-next-line incorrect-equality
        if (r.registeredAt == 0) revert PoolNotRegistered(pool);
        uint256 readyAt = r.registeredAt + p.minPoolAge;
        // A watch period of a day or more; a few seconds of sequencer drift cannot matter.
        // slither-disable-next-line timestamp
        if (block.timestamp < readyAt) revert PoolTooYoung(readyAt);

        (bool ok, int24 tick, uint128 recent) =
            PoolDepth.read(IUniswapV3PoolOracle(pool), HISTORY_WINDOW);
        if (!ok) revert InsufficientHistory(pool);
        (bool nowOk,, uint160 secondsPerLiquidity) = _observeNow(pool);
        if (!nowOk) revert InsufficientHistory(pool);
        uint128 watched = PoolDepth.harmonicLiquidity(
            block.timestamp - r.registeredAt, r.secondsPerLiquidityX128, secondsPerLiquidity
        );

        cost = _bandCost(pool, tick, recent < watched ? recent : watched, r.usdcIsToken1);
        cap = Math.mulDiv(cost, p.openInterestShareBps, BPS);
    }

    /// @dev Cost to move the price 2% at the thinner side within 2% of `tick`, up or down, with
    ///      `liquidity` in range at `tick`; an unreadable tick table counts as no depth.
    function _bandCost(address pool, int24 tick, uint128 liquidity, bool usdcIsToken1)
        internal
        view
        returns (uint256)
    {
        (bool ok, uint128 band) = PoolBand.bandLiquidity(IUniswapV3PoolTicks(pool), tick, liquidity);
        return PoolDepth.moveCost(tick, ok ? band : 0, usdcIsToken1);
    }

    /// @dev The pool's cumulative tick and seconds per liquidity now; ok = false if unreadable.
    function _observeNow(address pool)
        internal
        view
        returns (bool ok, int56 tickCumulative, uint160 secondsPerLiquidity)
    {
        uint32[] memory secondsAgos = new uint32[](1);
        try IUniswapV3PoolOracle(pool).observe(secondsAgos) returns (
            int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityX128s
        ) {
            if (tickCumulatives.length != 1 || secondsPerLiquidityX128s.length != 1) {
                return (false, 0, 0);
            }
            return (true, tickCumulatives[0], secondsPerLiquidityX128s[0]);
        } catch {
            return (false, 0, 0);
        }
    }
}
