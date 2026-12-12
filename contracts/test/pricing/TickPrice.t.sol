// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TickPrice} from "../../src/pricing/TickPrice.sol";

contract TickPriceHarness {
    function sqrtRatioAtTick(int24 tick) external pure returns (uint160) {
        return TickPrice.sqrtRatioAtTick(tick);
    }

    function quotePrice(int24 tick, bool baseIsToken0, uint8 baseDecimals, uint8 quoteDecimals)
        external
        pure
        returns (uint256)
    {
        return TickPrice.quotePrice(tick, baseIsToken0, baseDecimals, quoteDecimals);
    }
}

/// @dev Reference values were computed independently with 150-digit decimal arithmetic.
contract TickPriceTest is Test {
    TickPriceHarness internal h;

    // 1e-14 relative for sqrt ratios, 1e-11 relative for prices.
    uint256 internal constant SQRT_TOLERANCE = 1e4;
    uint256 internal constant PRICE_TOLERANCE = 1e7;

    function setUp() public {
        h = new TickPriceHarness();
    }

    /// @dev The result rounds up, so tiny ratios may sit one unit above the floored reference.
    function _checkSqrt(int24 tick, uint256 expected) internal view {
        uint256 actual = h.sqrtRatioAtTick(tick);
        if (actual > expected ? actual - expected <= 1 : expected - actual <= 1) return;
        assertApproxEqRel(actual, expected, SQRT_TOLERANCE);
    }

    function _checkPrice(
        int24 tick,
        bool baseIsToken0,
        uint8 baseDecimals,
        uint8 quoteDecimals,
        uint256 expected
    ) internal view {
        assertApproxEqRel(
            h.quotePrice(tick, baseIsToken0, baseDecimals, quoteDecimals), expected, PRICE_TOLERANCE
        );
    }

    function test_TickRange() public pure {
        assertEq(TickPrice.MIN_TICK, -887_272);
        assertEq(TickPrice.MAX_TICK, 887_272);
    }

    function test_SqrtRatioMatchesReference() public view {
        _checkSqrt(0, 79_228_162_514_264_337_593_543_950_336);
        _checkSqrt(1, 79_232_123_823_359_799_118_286_999_567);
        _checkSqrt(-1, 79_224_201_403_219_477_170_569_942_573);
        _checkSqrt(10, 79_267_784_519_130_042_428_790_663_798);
        _checkSqrt(-10, 79_188_560_314_459_151_373_725_315_959);
        _checkSqrt(1000, 83_290_069_058_676_223_003_182_343_269);
        _checkSqrt(-1000, 75_364_347_830_767_020_784_054_125_654);
        _checkSqrt(-6932, 56_022_262_241_300_288_188_759_753_412);
        _checkSqrt(6932, 112_046_559_425_783_515_914_356_180_038);
        _checkSqrt(50_000, 965_075_977_353_221_155_028_623_082_915);
        _checkSqrt(-50_000, 6_504_256_538_020_985_011_912_221_506);
        _checkSqrt(200_000, 1_744_244_129_640_337_381_386_292_603_617_837);
        _checkSqrt(-200_000, 3_598_751_819_609_688_046_946_418);
        _checkSqrt(400_000, 38_400_329_974_042_030_913_961_448_288_716_136_753);
        _checkSqrt(-400_000, 163_464_786_360_687_385_625);
        _checkSqrt(887_271, 1_461_373_636_630_004_318_672_046_398_259_762_639_463_073_250_156);
        _checkSqrt(-887_271, 4_295_343_489);
        _checkSqrt(887_272, 1_461_446_703_485_210_103_244_672_773_810_124_308_346_321_380_902);
        _checkSqrt(-887_272, 4_295_128_738);
    }

    function test_SqrtRatioAtRangeEnds() public view {
        assertEq(h.sqrtRatioAtTick(TickPrice.MIN_TICK), 4_295_128_739);
        assertEq(
            h.sqrtRatioAtTick(TickPrice.MAX_TICK),
            1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342
        );
        assertEq(h.sqrtRatioAtTick(0), 2 ** 96);
    }

    function test_RevertsOutsideTickRange() public {
        vm.expectRevert(abi.encodeWithSelector(TickPrice.TickOutOfRange.selector, -887_273));
        h.sqrtRatioAtTick(-887_273);
        vm.expectRevert(abi.encodeWithSelector(TickPrice.TickOutOfRange.selector, 887_273));
        h.sqrtRatioAtTick(887_273);
    }

    function test_PriceMatchesReference() public view {
        // 18-decimal token against 6-decimal USDC, USDC as token1.
        _checkPrice(-276_324, true, 18, 6, 1_000_002_643_830_950_670);
        _checkPrice(-253_298, true, 18, 6, 9_999_024_332_681_109_973);
        _checkPrice(-299_350, true, 18, 6, 100_010_286_443_692_712);
        _checkPrice(-345_400, true, 18, 6, 1_000_503_406_452_506);
        _checkPrice(-414_486, true, 18, 6, 1_000_003_965_749);
        // Same prices with USDC as token0.
        _checkPrice(276_324, false, 18, 6, 1_000_002_643_830_950_670);
        _checkPrice(253_298, false, 18, 6, 9_999_024_332_681_109_973);
        _checkPrice(345_400, false, 18, 6, 1_000_503_406_452_506);
        // 8-decimal token.
        _checkPrice(-92_109, true, 8, 6, 9_999_008_911_870_882);
        _checkPrice(92_109, false, 8, 6, 9_999_008_911_870_882);
        // Equal decimals.
        _checkPrice(0, true, 6, 6, 1e18);
        _checkPrice(0, false, 6, 6, 1e18);
        _checkPrice(0, true, 18, 18, 1e18);
        _checkPrice(23_028, true, 6, 6, 10_000_997_796_590_377_308);
        _checkPrice(-23_028, false, 6, 6, 10_000_997_796_590_377_308);
    }

    function test_PriceAtRangeEndsDoesNotOverflow() public view {
        assertGt(h.quotePrice(TickPrice.MAX_TICK, true, 18, 6), 0);
        assertGt(h.quotePrice(TickPrice.MIN_TICK, false, 18, 6), 0);
        h.quotePrice(TickPrice.MIN_TICK, true, 0, 18);
        h.quotePrice(TickPrice.MAX_TICK, false, 0, 18);
    }

    function testFuzz_SqrtRatioIsStrictlyIncreasing(int24 tick) public view {
        tick = int24(bound(tick, TickPrice.MIN_TICK, TickPrice.MAX_TICK - 1));
        assertLt(h.sqrtRatioAtTick(tick), h.sqrtRatioAtTick(tick + 1));
    }

    function testFuzz_SqrtRatioRejectsEveryTickOutsideRange(int24 tick, bool above) public {
        // Every int24 tick outside the range, on either side, with no input rejected.
        tick = above
            ? int24(bound(tick, int256(TickPrice.MAX_TICK) + 1, type(int24).max))
            : int24(bound(tick, type(int24).min, int256(TickPrice.MIN_TICK) - 1));
        vm.expectRevert(abi.encodeWithSelector(TickPrice.TickOutOfRange.selector, tick));
        h.sqrtRatioAtTick(tick);
    }

    function testFuzz_OneTickIsOneBasisPoint(int24 tick, bool baseIsToken0) public view {
        tick = int24(bound(tick, -200_000, 200_000));
        uint256 p0 = h.quotePrice(tick, baseIsToken0, 6, 6);
        uint256 p1 = h.quotePrice(tick + 1, baseIsToken0, 6, 6);
        if (baseIsToken0) {
            assertApproxEqRel(p1 * 10_000, p0 * 10_001, 1e12);
        } else {
            assertApproxEqRel(p0 * 10_000, p1 * 10_001, 1e12);
        }
    }

    function testFuzz_TokenOrderIsMirrored(int24 tick, uint8 baseDecimals) public view {
        tick = int24(bound(tick, -150_000, 300_000));
        baseDecimals = uint8(bound(baseDecimals, 6, 18));
        uint256 asToken0 = h.quotePrice(tick, true, baseDecimals, 6);
        uint256 asToken1 = h.quotePrice(-tick, false, baseDecimals, 6);
        assertApproxEqRel(asToken0, asToken1, 1e9);
    }

    function testFuzz_PriceScalesWithDecimals(int24 tick, uint8 baseDecimals) public view {
        tick = int24(bound(tick, -100_000, 200_000));
        baseDecimals = uint8(bound(baseDecimals, 6, 17));
        uint256 p = h.quotePrice(tick, true, baseDecimals, 6);
        uint256 pMore = h.quotePrice(tick, true, baseDecimals + 1, 6);
        assertApproxEqRel(pMore, p * 10, 1e10);
    }
}
