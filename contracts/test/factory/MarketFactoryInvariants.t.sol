// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {PoolDepth} from "../../src/pricing/PoolDepth.sol";
import {PricingConstants} from "../../src/pricing/PricingConstants.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockDexFactory} from "../mocks/MockDexFactory.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

/// @notice Drives one factory through new pools (genuine and fake), registrations, time,
///         tick and liquidity moves, launches on random tiers with random stakes, and reads
///         of every adapter with foreign sources. Records what each launch should produce and
///         counts anything that breaks the launch rules. At most MAX_LAUNCHES markets per run:
///         pinning, presets and replacement need a handful, and every check stays cheap.
contract FactoryHandler is Test {
    uint24 internal constant FEE = 3000;
    int24 internal constant ONE_USDC_TICK = -276_324;
    uint256 public constant MAX_LAUNCHES = 8;

    struct Launched {
        address market;
        address adapter;
        address pool;
        MarketTiers.Tier tier;
        uint256 maxOpenInterest;
        bytes32 source;
    }

    MarketFactory public factory;
    TestUSDC public usdc;
    MockDexFactory public dex;
    address public creator = makeAddr("creator");

    MockLaunchPool[] public good;
    MockLaunchPool[] public bad;
    Launched[] internal _launched;

    uint256 public badSuccesses;
    uint256 public badRejections;
    uint256 public duplicateSuccesses;
    uint256 public capMismatches;
    uint256 public foreignReadSuccesses;
    uint256 public foreignReads;
    /// The newest market launched on each pool, which the registry must point to.
    mapping(address pool => address market) public newestMarketOf;
    /// One plus the index of the market last launched or read; zero before any.
    uint256 public lastTouched;

    constructor(MarketFactory factory_, TestUSDC usdc_, MockDexFactory dex_) {
        factory = factory_;
        usdc = usdc_;
        dex = dex_;
    }

    function launchedCount() external view returns (uint256) {
        return _launched.length;
    }

    function launched(uint256 i) external view returns (Launched memory) {
        return _launched[i];
    }

    // ------------------------------------------------------------- pools

    /// A genuine pool of a new token against USDC, on either side, at a random depth.
    function newPool(bool usdcIsToken1, int24 tickOffset, uint128 l) public returns (uint256) {
        MockERC20Decimals t = new MockERC20Decimals("Token", "TKN", 18);
        int24 base = int24(bound(tickOffset, -5000, 5000)) + ONE_USDC_TICK;
        int24 tick = usdcIsToken1 ? base : -base;
        (address t0, address t1) =
            usdcIsToken1 ? (address(t), address(usdc)) : (address(usdc), address(t));
        MockLaunchPool p =
            new MockLaunchPool(t0, t1, address(dex), FEE, tick, uint128(bound(l, 1e17, 1e21)));
        dex.setPool(t0, t1, FEE, address(p));
        good.push(p);
        return good.length - 1;
    }

    /// A pool the factory must refuse: from another factory, an imitation, or no USDC side.
    function newBadPool(uint256 kind) public returns (MockLaunchPool p) {
        MockERC20Decimals t = new MockERC20Decimals("Token", "TKN", 18);
        uint256 k = kind % 3;
        if (k == 0) {
            p = new MockLaunchPool(address(t), address(usdc), address(0xF00D), FEE, 0, 1e20);
            dex.setPool(address(t), address(usdc), FEE, address(p));
        } else if (k == 1) {
            p = new MockLaunchPool(address(t), address(usdc), address(dex), FEE, 0, 1e20);
        } else {
            MockERC20Decimals t2 = new MockERC20Decimals("Other", "OTH", 18);
            p = new MockLaunchPool(address(t), address(t2), address(dex), FEE, 0, 1e20);
            dex.setPool(address(t), address(t2), FEE, address(p));
        }
        bad.push(p);
    }

    function register(uint256 i, uint16 cardinality) external {
        if (good.length == 0) return;
        try factory.registerPool(address(good[i % good.length]), cardinality) {} catch {}
    }

    /// Bad pools are always refused, at registration and at launch.
    function tryBadPool(uint256 kind, uint256 tierSeed) public {
        MockLaunchPool p = newBadPool(kind);
        try factory.registerPool(address(p), 0) {
            ++badSuccesses;
        } catch {
            ++badRejections;
        }
        vm.prank(creator);
        try factory.createMarket(address(p), MarketTiers.Tier(tierSeed % 2), 0) {
            ++badSuccesses;
        } catch {}
    }

    function setTick(uint256 i, int24 offset) external {
        if (good.length == 0) return;
        MockLaunchPool p = good[i % good.length];
        int24 base = int24(bound(offset, -5000, 5000)) + ONE_USDC_TICK;
        p.setTick(p.token1() == address(usdc) ? base : -base);
    }

    function setLiquidity(uint256 i, uint128 l) external {
        if (good.length == 0) return;
        good[i % good.length].setLiquidity(uint128(bound(l, 1e15, 1e21)));
    }

    function elapse(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1 minutes, 3 days));
    }

    // ------------------------------------------------------------ launches

    function create(uint256 i, uint256 tierSeed, uint256 stake) public {
        if (good.length == 0 || _launched.length >= MAX_LAUNCHES) return;
        MockLaunchPool p = good[i % good.length];
        MarketTiers.Tier tier = MarketTiers.Tier(tierSeed % 2);
        address existing = factory.marketOf(address(p));
        bool existingActive = existing != address(0) && !factory.isInactive(existing);
        uint256 expected = _expectedCap(p, tier);
        stake = bound(stake, 0, 20_000e6);
        deal(address(usdc), creator, stake);
        vm.startPrank(creator);
        usdc.approve(address(factory), stake);
        try factory.createMarket(address(p), tier, stake) returns (address m, address a) {
            if (existingActive) ++duplicateSuccesses;
            if (PerpMarket(m).maxOpenInterest() != expected) ++capMismatches;
            _launched.push(Launched(m, a, address(p), tier, expected, PoolTwapAdapter(a).source()));
            newestMarketOf[address(p)] = m;
            lastTouched = _launched.length;
        } catch {}
        vm.stopPrank();
    }

    /// A launch in every run: a fresh deep pool, registered, aged for its tier, launched.
    function launchFresh(bool usdcIsToken1, uint256 tierSeed, uint256 stake) external {
        if (_launched.length >= MAX_LAUNCHES) return;
        uint256 i = newPool(usdcIsToken1, 0, 1e20);
        factory.registerPool(address(good[i]), 0);
        vm.warp(block.timestamp + MarketTiers.params(MarketTiers.Tier(tierSeed % 2)).minPoolAge);
        uint256 minimum = MarketTiers.params(MarketTiers.Tier(tierSeed % 2)).minCreatorStake;
        create(i, tierSeed, minimum + bound(stake, 0, 10_000e6));
    }

    // ------------------------------------------------------- foreign reads

    /// Every adapter read naming a source other than the pinned one must revert.
    function readForeign(uint256 i, bytes32 source, uint256 which) external {
        if (_launched.length == 0) return;
        uint256 index = i % _launched.length;
        lastTouched = index + 1;
        Launched memory l = _launched[index];
        if (source == l.source) source = bytes32(uint256(l.source) ^ 1);
        PoolTwapAdapter a = PoolTwapAdapter(l.adapter);
        ++foreignReads;
        uint256 w = which % 6;
        bool ok;
        if (w == 0) {
            try a.markPrice(source) {
                ok = true;
            } catch {}
        } else if (w == 1) {
            try a.entryReference(source) {
                ok = true;
            } catch {}
        } else if (w == 2) {
            try a.checkEntry(source, 1e18) {
                ok = true;
            } catch {}
        } else if (w == 3) {
            try a.markWithinEntryBand(source) {
                ok = true;
            } catch {}
        } else if (w == 4) {
            try a.openInterestCap(source) {
                ok = true;
            } catch {}
        } else {
            try a.entryTwap(source) {
                ok = true;
            } catch {}
        }
        if (ok) ++foreignReadSuccesses;
    }

    // ------------------------------------------------------------ expected

    /// What the launch cap must be, computed here from the pool's own readings. Zero when the
    /// pool cannot answer (the launch must then fail anyway).
    function _expectedCap(MockLaunchPool p, MarketTiers.Tier tier) internal view returns (uint256) {
        IMarketFactory.Registration memory r = factory.registration(address(p));
        if (r.registeredAt == 0 || block.timestamp == r.registeredAt) return 0;
        uint32[] memory ago = new uint32[](2);
        ago[0] = 30 minutes;
        try p.observe(ago) returns (int56[] memory tc, uint160[] memory spl) {
            int56 d = tc[1] - tc[0];
            int56 avg = d / 1800;
            if (d < 0 && d % 1800 != 0) --avg;
            uint160 recentDelta;
            uint160 watchDelta;
            unchecked {
                recentDelta = spl[1] - spl[0];
                watchDelta = spl[1] - r.secondsPerLiquidityX128;
            }
            if (recentDelta == 0 || watchDelta == 0) return 0;
            uint256 recent = Math.mulDiv(1800, 1 << 128, recentDelta);
            uint256 watched = Math.mulDiv(block.timestamp - r.registeredAt, 1 << 128, watchDelta);
            uint256 l = Math.min(Math.min(recent, watched), type(uint128).max);
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 cost = PoolDepth.moveCost(int24(avg), uint128(l), r.usdcIsToken1);
            return cost * MarketTiers.params(tier).openInterestShareBps / 10_000;
        } catch {
            return 0;
        }
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 128
/// forge-config: ci.invariant.runs = 64
/// forge-config: ci.invariant.depth = 128
/// forge-config: nightly.invariant.runs = 1000
/// forge-config: nightly.invariant.depth = 1000
contract MarketFactoryInvariantTest is Test {
    TestUSDC internal usdc;
    MockDexFactory internal dex;
    MarketFactory internal factory;
    FactoryHandler internal handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        dex = new MockDexFactory();
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        MarketDeployer d = new MarketDeployer(predicted);
        factory = new MarketFactory(IERC20(address(usdc)), makeAddr("treasury"), address(dex), d);
        handler = new FactoryHandler(factory, usdc, dex);
        handler.newPool(true, 0, 1e20);
        handler.newPool(false, 0, 1e20);
        targetContract(address(handler));
    }

    /// Pinning and presets of one recorded market: its adapter is pinned to its pool, the
    /// market reads that same source, the move cap and open-interest share are its tier's
    /// presets (the cap at least the contract minimum), the launch cap is the one computed from
    /// the pool, and the factory's record of it is unchanged.
    function _checkMarket(FactoryHandler.Launched memory l) internal view {
        PoolTwapAdapter a = PoolTwapAdapter(l.adapter);
        PerpMarket m = PerpMarket(l.market);
        assertEq(a.pool(), l.pool, "adapter pool changed");
        assertEq(a.source(), bytes32(uint256(uint160(l.pool))), "source not the pool");
        assertEq(a.source(), l.source, "adapter source changed");
        assertEq(m.source(), l.source, "market source differs");
        assertEq(address(m.adapter()), l.adapter, "market adapter changed");
        uint256 cap = a.moveCapBps();
        assertEq(cap, MarketTiers.params(l.tier).moveCapBps, "move cap not the preset");
        assertGe(cap, PricingConstants.MIN_MOVE_CAP_BPS, "move cap below minimum");
        assertEq(uint256(m.tier()), uint256(l.tier));
        assertEq(a.openInterestShareBps(), MarketTiers.params(l.tier).openInterestShareBps);
        assertEq(m.maxOpenInterest(), l.maxOpenInterest);
        IMarketFactory.MarketInfo memory info = factory.info(l.market);
        assertEq(info.pool, l.pool);
        assertEq(info.adapter, l.adapter);
        assertEq(uint256(info.tier), uint256(l.tier));
    }

    /// The market launched or read in the last call, if any.
    function _checkLastTouched() internal view {
        uint256 t = handler.lastTouched();
        if (t != 0) _checkMarket(handler.launched(t - 1));
    }

    /// Invariant 5: a market's price source is fixed. The market touched in this call is
    /// pinned to its pool (every market is swept in afterInvariant), and every read naming
    /// another source reverts.
    function invariant_PriceSourceFixed() public view {
        _checkLastTouched();
        assertEq(handler.foreignReadSuccesses(), 0, "foreign source read succeeded");
    }

    /// Invariant 6: the circuit breaker is never off. Checked on the market touched in this
    /// call, and on every market in afterInvariant.
    function invariant_CircuitBreakerOn() public view {
        _checkLastTouched();
    }

    /// No raw numbers: every launch cap matched the one computed from the pool at launch.
    function invariant_LaunchParametersFromPresets() public view {
        assertEq(handler.capMismatches(), 0, "launch cap not from pool depth");
    }

    /// Bad pools never produce a market, and a pool never has two active markets: a second
    /// market launches only after the first became inactive.
    function invariant_OnlyGenuinePoolsOneActivePerPool() public view {
        assertEq(handler.badSuccesses(), 0, "bad pool accepted");
        assertEq(handler.duplicateSuccesses(), 0, "second market beside an active one");
        assertEq(factory.marketCount(), handler.launchedCount(), "registry count differs");
    }

    /// Once per run: every market's pinning and presets, the registry pointing each pool to
    /// its newest market, and proof the run exercised launches, bad pools and foreign reads.
    function afterInvariant() public view {
        uint256 n = handler.launchedCount();
        for (uint256 i; i < n; ++i) {
            FactoryHandler.Launched memory l = handler.launched(i);
            _checkMarket(l);
            assertEq(factory.marketAt(i), l.market, "registry order changed");
            assertEq(
                factory.marketOf(l.pool), handler.newestMarketOf(l.pool), "registry not newest"
            );
        }
        assertGt(n, 0, "no market launched in this run");
        assertLe(n, handler.MAX_LAUNCHES());
        assertGt(handler.badRejections(), 0, "no bad pool rejected in this run");
        assertGt(handler.foreignReads(), 0, "no foreign read in this run");
    }
}
