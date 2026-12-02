// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {HyperCoreAdapter} from "../../src/pricing/HyperCoreAdapter.sol";
import {CappedPriceAdapter} from "../../src/pricing/CappedPriceAdapter.sol";
import {PricingConstants} from "../../src/pricing/PricingConstants.sol";
import {IUniswapV3PoolOracle} from "../../src/pricing/interfaces/IUniswapV3PoolOracle.sol";
import {IHyperCorePriceSource} from "../../src/pricing/interfaces/IHyperCorePriceSource.sol";
import {MockHyperCorePrices} from "../../src/mocks/MockHyperCorePrices.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockTwapPool} from "../mocks/MockTwapPool.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

/// @notice Drives one adapter with random source moves, time jumps, outages and updates,
///         recording any accepted step that breaks the move cap or overshoots its source.
abstract contract AdapterHandler is Test {
    CappedPriceAdapter public adapter;
    uint256 public capViolations;
    uint256 public overshoots;
    uint256 public foreignReadsAccepted;
    uint256 public acceptedUpdates;

    function elapse(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, 2 hours));
    }

    function update() external {
        uint256 prev = adapter.lastPrice();
        if (!adapter.update()) return;
        ++acceptedUpdates;
        uint256 next = adapter.lastPrice();
        uint256 raw = adapter.lastRawPrice();
        uint256 diff = prev > next ? prev - next : next - prev;
        uint256 maxStep = Math.max(1, Math.mulDiv(prev, adapter.moveCapBps(), PricingConstants.BPS));
        if (diff > maxStep) {
            ++capViolations;
        }
        if (next < Math.min(prev, raw) || next > Math.max(prev, raw)) ++overshoots;
    }

    function readForeign(bytes32 foreign) external {
        if (foreign == adapter.source()) return;
        try adapter.markPrice(foreign) {
            ++foreignReadsAccepted;
        } catch {}
    }
}

contract PoolHandler is AdapterHandler {
    MockTwapPool public pool;

    constructor(MockTwapPool pool_, PoolTwapAdapter adapter_) {
        pool = pool_;
        adapter = adapter_;
    }

    function moveTick(int256 delta) external {
        int256 next = int256(pool.currentTick()) + bound(delta, -20_000, 20_000);
        pool.setTick(int24(bound(next, -400_000, -150_000)));
    }

    function outage(bool fails) external {
        pool.setObserveFails(fails);
    }
}

contract HyperCoreHandler is AdapterHandler {
    MockHyperCorePrices public prices;
    uint32 public feed;

    /// @dev Deploys the price mock itself, so the handler is the mock's operator.
    constructor(uint32 feed_) {
        feed = feed_;
        prices = new MockHyperCorePrices();
        prices.setPrices(feed_, 100e18, 100e18, vm.getBlockTimestamp());
    }

    function setAdapter(HyperCoreAdapter adapter_) external {
        require(address(adapter) == address(0), "set");
        adapter = adapter_;
    }

    function post(uint256 oracle, uint256 markBps, uint256 age) external {
        oracle = bound(oracle, 1e12, 1e24);
        uint256 mark = Math.mulDiv(oracle, bound(markBps, 9800, 10_200), PricingConstants.BPS);
        age = bound(age, 0, 5);
        prices.setPrices(feed, oracle, mark, vm.getBlockTimestamp() - age);
    }
}

contract PoolTwapAdapterInvariantTest is Test {
    PoolTwapAdapter internal adapter;
    PoolHandler internal handler;
    bytes32 internal pinned;
    uint256 internal cap;

    function setUp() public {
        vm.warp(1_800_000_000);
        TestUSDC usdc = new TestUSDC();
        MockERC20Decimals token = new MockERC20Decimals("Base", "BASE", 18);
        MockTwapPool pool = new MockTwapPool(address(token), address(usdc), -276_324);
        vm.warp(vm.getBlockTimestamp() + 30 minutes);
        adapter = new PoolTwapAdapter(IUniswapV3PoolOracle(address(pool)), address(usdc), 200, 5000);
        pinned = adapter.source();
        cap = adapter.moveCapBps();

        handler = new PoolHandler(pool, adapter);
        targetContract(address(handler));
    }

    /// Price source is fixed: the pinned pool never changes.
    function invariant_SourceIsPinned() public view {
        assertEq(adapter.source(), pinned);
        assertEq(adapter.pool(), address(uint160(uint256(pinned))));
    }

    /// Circuit breaker can't be off: the cap never changes and stays at least the minimum.
    function invariant_CapNeverBelowMinimum() public view {
        assertEq(adapter.moveCapBps(), cap);
        assertGe(adapter.moveCapBps(), PricingConstants.MIN_MOVE_CAP_BPS);
        assertLe(adapter.moveCapBps(), PricingConstants.MAX_MOVE_CAP_BPS);
    }

    function invariant_EveryAcceptedStepWithinCap() public view {
        assertEq(handler.capViolations(), 0);
        assertEq(handler.overshoots(), 0);
    }

    function invariant_ForeignSourceNeverRead() public view {
        assertEq(handler.foreignReadsAccepted(), 0);
    }

    function invariant_PriceAndTimeStayValid() public view {
        assertGt(adapter.lastPrice(), 0);
        assertLe(adapter.lastUpdatedAt(), vm.getBlockTimestamp());
    }
}

contract HyperCoreAdapterInvariantTest is Test {
    HyperCoreAdapter internal adapter;
    HyperCoreHandler internal handler;
    bytes32 internal pinned;
    uint256 internal cap;

    function setUp() public {
        vm.warp(1_800_000_000);
        handler = new HyperCoreHandler(7);
        adapter = new HyperCoreAdapter(IHyperCorePriceSource(address(handler.prices())), 7, 100);
        handler.setAdapter(adapter);
        pinned = adapter.source();
        cap = adapter.moveCapBps();

        bytes4[] memory selectors = new bytes4[](4);
        selectors[0] = AdapterHandler.elapse.selector;
        selectors[1] = AdapterHandler.update.selector;
        selectors[2] = AdapterHandler.readForeign.selector;
        selectors[3] = HyperCoreHandler.post.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    function invariant_SourceIsPinned() public view {
        assertEq(adapter.source(), pinned);
        assertEq(adapter.feedId(), 7);
    }

    function invariant_CapNeverBelowMinimum() public view {
        assertEq(adapter.moveCapBps(), cap);
        assertGe(adapter.moveCapBps(), PricingConstants.MIN_MOVE_CAP_BPS);
        assertLe(adapter.moveCapBps(), PricingConstants.MAX_MOVE_CAP_BPS);
    }

    function invariant_EveryAcceptedStepWithinCap() public view {
        assertEq(handler.capViolations(), 0);
        assertEq(handler.overshoots(), 0);
    }

    function invariant_ForeignSourceNeverRead() public view {
        assertEq(handler.foreignReadsAccepted(), 0);
    }

    function invariant_PriceAndTimeStayValid() public view {
        assertGt(adapter.lastPrice(), 0);
        assertLe(adapter.lastUpdatedAt(), vm.getBlockTimestamp());
    }
}
