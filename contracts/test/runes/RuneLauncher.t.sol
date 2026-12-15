// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {TickMath} from "../../src/pricing/TickMath.sol";
import {IRuneLauncher} from "../../src/runes/IRuneLauncher.sol";
import {IRuneToken} from "../../src/runes/IRuneToken.sol";
import {RuneLauncher} from "../../src/runes/RuneLauncher.sol";
import {RuneMarketCreator} from "../../src/runes/RuneMarketCreator.sol";
import {RuneSeed} from "../../src/runes/RuneSeed.sol";
import {RuneToken} from "../../src/runes/RuneToken.sol";
import {UniswapV3Artifacts} from "../../script/UniswapV3Artifacts.sol";
import {IUniswapV3PoolFull} from "../utils/RealUniswapBase.sol";
import {RuneBase} from "./RuneBase.sol";

interface IPoolMove {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);

    function token0() external view returns (address);

    function initialize(uint160 sqrtPriceX96) external;

    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        bytes calldata data
    ) external returns (int256, int256);

    function mint(
        address recipient,
        int24 tickLower,
        int24 tickUpper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256, uint256);
}

/// Someone who moves a rune's pool before the seal and puts dollars in it, paying only in
/// dollars.
contract PoolMover {
    IERC20 internal immutable USDC;

    constructor(IERC20 usdc_) {
        USDC = usdc_;
    }

    function move(address pool, uint160 target) external {
        (uint160 current,,,,,,) = IPoolMove(pool).slot0();
        IPoolMove(pool).swap(address(this), current > target, type(int256).max, target, "");
    }

    function addDollars(address pool, int24 lower, int24 upper, uint128 liquidity) external {
        IPoolMove(pool).mint(address(this), lower, upper, liquidity, "");
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        _pay(msg.sender, a0 > 0 ? uint256(a0) : 0, a1 > 0 ? uint256(a1) : 0);
    }

    function uniswapV3MintCallback(uint256 a0, uint256 a1, bytes calldata) external {
        _pay(msg.sender, a0, a1);
    }

    function _pay(address pool, uint256 a0, uint256 a1) internal {
        bool usdcIs0 = IPoolMove(pool).token0() == address(USDC);
        (uint256 dollars, uint256 other) = usdcIs0 ? (a0, a1) : (a1, a0);
        require(other == 0, "mover holds no rune");
        if (dollars > 0) USDC.transfer(pool, dollars);
    }
}

/// @notice The rune launcher end to end, against our market factory and the official Uniswap v3
///         contracts: etch, mint, seal, refund, open the market and pass creator fees on.
contract RuneLauncherTest is RuneBase {
    address internal carol = makeAddr("carol");
    address internal mallory = makeAddr("mallory");

    event Etched(
        uint256 indexed runeId,
        address indexed etcher,
        address indexed token,
        address pool,
        string name,
        string symbol,
        IRuneLauncher.Terms terms,
        uint160 sqrtPriceX96,
        int24 tickLower,
        int24 tickUpper
    );
    event Minted(
        uint256 indexed runeId,
        address indexed minter,
        uint256 count,
        uint256 tokens,
        uint256 paid,
        uint256 totalMinted
    );
    event Refunded(
        uint256 indexed runeId, address indexed account, uint256 tokensBurned, uint256 paid
    );
    event CreatorFeesForwarded(
        uint256 indexed runeId, address indexed etcher, address indexed market, uint256 amount
    );

    // ---------------------------------------------------------------- etch

    function test_Wiring() public view {
        assertEq(address(runes.marketFactory()), address(factory));
        assertEq(runes.dexFactory(), dex);
        assertEq(address(runes.usdc()), address(usdc));
        assertEq(runes.POOL_FEE(), 3000);
        assertEq(runes.CARDINALITY_NEXT(), launcher.CARDINALITY_NEXT());
        assertEq(RuneSeed.RANGE_TICKS, launcher.RANGE_TICKS());
        assertEq(runes.runeCount(), 0);
    }

    function test_ConstructorRefusesZeroFactory() public {
        vm.expectRevert(IRuneLauncher.ZeroAddress.selector);
        new RuneLauncher(IMarketFactory(address(0)));
    }

    function test_EtchDeploysTokenAndOpensPool() public {
        IRuneLauncher.Terms memory t = _terms();
        address predicted = _predictToken(etcher, "OKEAN\xe2\x80\xa2PERPS", "OKP", 1);
        address pool = UniswapV3Artifacts.poolAddress(dex, predicted, address(usdc), 3000);
        RuneSeed.Plan memory plan = runes.seedPlan(t, address(usdc) > predicted);
        vm.expectEmit(address(runes));
        emit Etched(
            1,
            etcher,
            predicted,
            pool,
            "OKEAN\xe2\x80\xa2PERPS",
            "OKP",
            t,
            plan.sqrtPriceX96,
            plan.tickLower,
            plan.tickUpper
        );
        uint256 runeId = _etch();

        assertEq(runeId, 1);
        assertEq(runes.runeCount(), 1);
        assertEq(runes.runeAt(0), 1);
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        RuneToken token = RuneToken(r.token);
        assertEq(r.token, predicted);
        assertEq(r.pool, pool);
        assertEq(r.etcher, etcher);
        assertEq(keccak256(abi.encode(r.terms)), keccak256(abi.encode(t)));
        assertEq(r.minted, 0);
        assertEq(r.sealedAt, 0);
        assertEq(r.usdcHeld, 0);
        assertEq(token.name(), "OKEAN\xe2\x80\xa2PERPS");
        assertEq(token.symbol(), "OKP");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 0);
        assertEq(token.launcher(), address(runes));
        assertEq(token.marketFactory(), address(factory));
        assertEq(token.pool(), pool);
        assertFalse(token.isSealed());
        (IRuneLauncher.Status s, uint256 opensAt) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Minting));
        assertEq(opensAt, 0);
        // Open at the mint price, with nothing in it.
        (uint160 sqrtPrice, int24 tick,,,,,) = IUniswapV3PoolFull(pool).slot0();
        assertEq(sqrtPrice, plan.sqrtPriceX96);
        assertEq(tick, plan.tick);
        assertEq(IUniswapV3PoolFull(pool).liquidity(), 0);
        assertEq(runes.runeIdOf("OKEANPERPS"), 1);
        assertEq(runes.runeIdOf("OKEAN\xe2\x80\xa2PERPS"), 1);
        assertEq(runes.runeIdOf("OKEANPERP"), 0);
    }

    /// The same letters are the same rune, wherever the spacers are.
    function test_NamesAreUniqueWithoutSpacers() public {
        _etch();
        string[3] memory same =
            ["OKEANPERPS", "O\xe2\x80\xa2KEANPERPS", "OKEAN\xe2\x80\xa2PERP\xe2\x80\xa2S"];
        for (uint256 i; i < same.length; ++i) {
            vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NameTaken.selector, 1));
            _etch(same[i], _terms());
        }
        assertEq(_etch("OKEAN\xe2\x80\xa2PERP", _terms()), 2);
        assertEq(runes.runeAt(1), 2);
    }

    function test_EtchChecksNameAndSymbol() public {
        vm.expectRevert(abi.encodeWithSignature("InvalidName()"));
        _etch("okean", _terms());
        IRuneLauncher.Terms memory t = _terms();
        vm.prank(etcher);
        vm.expectRevert(abi.encodeWithSignature("InvalidSymbol()"));
        runes.etch("OKEAN", "TOOLONG", t);
    }

    function test_EtchChecksEveryTerm() public {
        IRuneLauncher.Terms memory t = _terms();
        t.amountPerMint = 0;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidAmountPerMint.selector));
        t = _terms();
        t.mintPrice = 0;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidMintPrice.selector));
        t = _terms();
        t.mintCap = 0;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidMintCap.selector));
        t = _terms();
        t.mintStart = t.mintEnd;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidMintWindow.selector));
        t = _terms();
        t.mintEnd = uint64(block.timestamp);
        t.mintStart = t.mintEnd - 1;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidMintWindow.selector));
        t = _terms();
        t.premineBps = 1001;
        _expectEtchReverts(
            t, abi.encodeWithSelector(IRuneLauncher.PremineTooHigh.selector, uint256(1001))
        );
        t = _terms();
        t.maxMintsPerWallet = t.mintCap + 1;
        _expectEtchReverts(t, abi.encodeWithSelector(IRuneLauncher.InvalidWalletCap.selector));
        // A raise at or below the stake seeds nothing.
        t = _terms();
        t.mintCap = 200;
        _expectEtchReverts(
            t,
            abi.encodeWithSelector(IRuneLauncher.RaiseTooSmall.selector, 0, _guarded().minMoveCost)
        );
        // A price whose range leaves the pool's ticks, in either token order.
        t = _terms();
        t.mintPrice = 1;
        t.amountPerMint = type(uint128).max;
        t.mintCap = type(uint64).max;
        _expectEtchReverts(t, abi.encodeWithSelector(RuneSeed.PriceOutOfRange.selector));

        // The edges that pass: the most premine, a wallet cap of the whole cap, a window that
        // started before now.
        t = _terms();
        t.premineBps = 1000;
        t.maxMintsPerWallet = t.mintCap;
        t.mintStart = 0;
        t.mintEnd = uint64(block.timestamp + 1);
        vm.prank(etcher);
        assertEq(runes.etch("EDGE", "E", t), 1);
    }

    /// A token so cheap the market's price adapter would quote it at zero, at the position's
    /// cheapest edge, is refused in both token orders; one a little dearer is not.
    function test_PriceTheMarketCannotQuoteIsRefused() public {
        IRuneLauncher.Terms memory t = _terms();
        t.mintPrice = 1;
        t.amountPerMint = 1e36;
        t.mintCap = type(uint64).max;
        vm.expectRevert(RuneSeed.PriceOutOfRange.selector);
        runes.seedPlan(t, true);
        vm.expectRevert(RuneSeed.PriceOutOfRange.selector);
        runes.seedPlan(t, false);
        _expectEtchReverts(t, abi.encodeWithSelector(RuneSeed.PriceOutOfRange.selector));
        // A millionth of a dollar a token.
        t.mintPrice = 1;
        t.amountPerMint = 1e18;
        t.mintCap = 30_000_000_000;
        runes.seedPlan(t, true);
        runes.seedPlan(t, false);
    }

    /// The smallest raise etch accepts is the one whose seed reaches the Guarded depth
    /// minimum, from the factory's own tier numbers: one mint less is refused.
    function test_RaiseThresholdComesFromTheFactory() public {
        IRuneLauncher.Terms memory t = _terms();
        t.mintPrice = 1e6;
        t.amountPerMint = 1e18;
        address predicted = _predictToken(etcher, "EDGE", "OKP", 1);
        bool usdcIsToken1 = address(usdc) > predicted;
        uint256 lo = 1;
        uint256 hi = 100_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            t.mintCap = uint64(mid);
            if (runes.seedPlan(t, usdcIsToken1).moveCost >= _guarded().minMoveCost) hi = mid;
            else lo = mid + 1;
        }
        t.mintCap = uint64(lo - 1);
        RuneSeed.Plan memory below = runes.seedPlan(t, usdcIsToken1);
        _expectEtchRevertsNamed(
            "EDGE",
            t,
            abi.encodeWithSelector(
                IRuneLauncher.RaiseTooSmall.selector, below.moveCost, _guarded().minMoveCost
            )
        );
        t.mintCap = uint64(lo);
        assertEq(_etch("EDGE", t), 1);
        // A seed that thin still opens the market.
        _mint(alice, 1, lo);
        runes.seal(1);
        vm.warp(block.timestamp + _guarded().minPoolAge);
        (uint256 cost,) = factory.preview(runes.rune(1).pool, MarketTiers.Tier.Guarded);
        assertGe(cost, _guarded().minMoveCost);
        runes.openMarket(1);
    }

    /// Any terms etch accepts seal at the mint price and open their market after the watch
    /// period; any it refuses would not have passed the factory's depth check.
    function testFuzz_AcceptedTermsReachTheMarket(
        uint256 price,
        uint256 perMint,
        uint256 digits,
        uint256 raise
    ) public {
        price = bound(price, 1, 1e12);
        // Every order of magnitude of tokens per mint, up to the most Terms holds.
        perMint = bound(perMint, 1, Math.min(10 ** bound(digits, 0, 39), type(uint128).max));
        raise = bound(raise, 1, 100_000_000e6);
        IRuneLauncher.Terms memory t = _terms();
        t.mintPrice = uint128(price);
        t.amountPerMint = uint128(perMint);
        t.mintCap = uint64(bound(raise / price, 1, 1_000_000));
        bool usdcIsToken1 = address(usdc) > _predictToken(etcher, "FUZZ", "OKP", 1);

        bool deep;
        try runes.seedPlan(t, usdcIsToken1) returns (RuneSeed.Plan memory plan) {
            deep = plan.moveCost >= _guarded().minMoveCost;
        } catch {}
        if (!deep) {
            vm.prank(etcher);
            vm.expectRevert();
            runes.etch("FUZZ", "OKP", t);
            return;
        }
        uint256 runeId = _etch("FUZZ", t);
        _mint(alice, runeId, t.mintCap);
        runes.seal(runeId);
        _assertAtMintPrice(runeId);
        vm.warp(block.timestamp + _guarded().minPoolAge);
        (uint256 cost,) = factory.preview(runes.rune(runeId).pool, MarketTiers.Tier.Guarded);
        assertGe(cost, _guarded().minMoveCost);
        address market = runes.openMarket(runeId);
        assertEq(PerpMarket(market).creatorStake(), runes.rune(runeId).stake);
        assertEq(_balance(address(runes)), 0);
    }

    // ---------------------------------------------------------------- mint

    function test_MintPaysAndGives() public {
        uint256 runeId = _etch();
        deal(address(usdc), alice, 30e6);
        vm.startPrank(alice);
        usdc.approve(address(runes), 30e6);
        vm.expectEmit(address(runes));
        emit Minted(runeId, alice, 3, 30e18, 30e6, 3);
        runes.mint(runeId, 3);
        vm.stopPrank();
        assertEq(_balance(alice), 0);
        assertEq(_balance(address(runes)), 30e6);
        assertEq(_token(runeId).balanceOf(alice), 30e18);
        assertEq(runes.rune(runeId).minted, 3);
        assertEq(runes.rune(runeId).usdcHeld, 30e6);
        assertEq(runes.mintsOf(runeId, alice), 3);
    }

    function testFuzz_MintPaysAndGives(uint256 count) public {
        uint256 runeId = _etch();
        count = bound(count, 1, _terms().mintCap);
        _mint(alice, runeId, count);
        assertEq(_token(runeId).balanceOf(alice), count * 10e18);
        assertEq(_balance(address(runes)), count * 10e6);
        assertEq(_token(runeId).totalSupply(), count * 10e18);
    }

    function test_MintWindowEdges() public {
        IRuneLauncher.Terms memory t = _terms();
        t.mintStart = uint64(block.timestamp + 1 hours);
        t.mintEnd = uint64(block.timestamp + 2 hours);
        uint256 runeId = _etch("WINDOW", t);
        _expectMintReverts(
            runeId, 1, abi.encodeWithSelector(IRuneLauncher.MintNotStarted.selector, t.mintStart)
        );
        vm.warp(t.mintStart - 1);
        _expectMintReverts(
            runeId, 1, abi.encodeWithSelector(IRuneLauncher.MintNotStarted.selector, t.mintStart)
        );
        vm.warp(t.mintStart);
        _mint(alice, runeId, 1);
        vm.warp(t.mintEnd - 1);
        _mint(alice, runeId, 1);
        vm.warp(t.mintEnd);
        _expectMintReverts(
            runeId,
            1,
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Failed)
        );
        (IRuneLauncher.Status s,) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Failed));
    }

    function test_MintCapEdges() public {
        uint256 runeId = _etch();
        _mint(alice, runeId, 2699);
        _expectMintReverts(
            runeId, 2, abi.encodeWithSelector(IRuneLauncher.MintCapExceeded.selector, 1)
        );
        _expectMintReverts(runeId, 0, abi.encodeWithSelector(IRuneLauncher.ZeroCount.selector));
        _mint(bob, runeId, 1);
        (IRuneLauncher.Status s,) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.MintedOut));
        _expectMintReverts(
            runeId,
            1,
            abi.encodeWithSelector(
                IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.MintedOut
            )
        );
        // Minted out stays minted out after the window ends, and still seals.
        vm.warp(_terms().mintEnd + 10 days);
        (s,) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.MintedOut));
        _expectRefundReverts(
            alice,
            runeId,
            abi.encodeWithSelector(
                IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.MintedOut
            )
        );
        runes.seal(runeId);
    }

    function test_WalletCapEdges() public {
        IRuneLauncher.Terms memory t = _terms();
        t.maxMintsPerWallet = 5;
        uint256 runeId = _etch("CAPPED", t);
        _mint(alice, runeId, 3);
        _expectMintReverts(
            runeId, 3, abi.encodeWithSelector(IRuneLauncher.WalletCapExceeded.selector, 2)
        );
        _mint(alice, runeId, 2);
        _expectMintReverts(
            runeId, 1, abi.encodeWithSelector(IRuneLauncher.WalletCapExceeded.selector, 0)
        );
        _mint(bob, runeId, 5);
        assertEq(runes.mintsOf(runeId, alice), 5);
        assertEq(runes.mintsOf(runeId, bob), 5);
    }

    function test_UnknownRunes() public {
        _etch();
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.UnknownRune.selector, 0));
        runes.rune(0);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.UnknownRune.selector, 2));
        runes.status(2);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.UnknownRune.selector, 2));
        runes.runeAt(1);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.UnknownRune.selector, 2));
        runes.mint(2, 1);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.UnknownRune.selector, 2));
        runes.seal(2);
    }

    // ------------------------------------------------------------- refunds

    /// The window ends short of the mint-out: every holder burns their tokens for their
    /// dollars back, whoever minted them, and the premine never exists.
    function test_RefundsWhenTheMintFails() public {
        uint256 runeId = _etch();
        _mint(alice, runeId, 1000);
        _mint(bob, runeId, 500);
        RuneToken token = _token(runeId);
        vm.prank(bob);
        token.transfer(carol, 1234.5e18);
        _expectRefundReverts(
            alice,
            runeId,
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Minting)
        );

        vm.warp(_terms().mintEnd);
        vm.expectEmit(address(runes));
        emit Refunded(runeId, alice, 10_000e18, 10_000e6);
        vm.prank(alice);
        assertEq(runes.refund(runeId), 10_000e6);
        vm.prank(bob);
        assertEq(runes.refund(runeId), 3765.5e6);
        vm.prank(carol);
        assertEq(runes.refund(runeId), 1234.5e6);

        assertEq(_balance(alice), 10_000e6);
        assertEq(_balance(bob), 3765.5e6);
        assertEq(_balance(carol), 1234.5e6);
        assertEq(token.totalSupply(), 0);
        assertEq(token.balanceOf(etcher), 0);
        assertEq(_balance(address(runes)), 0);
        assertEq(runes.rune(runeId).usdcHeld, 0);
        _expectRefundReverts(
            alice, runeId, abi.encodeWithSelector(IRuneLauncher.NothingToRefund.selector)
        );
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Failed)
        );
        runes.seal(runeId);
    }

    /// However tokens move between holders, refunds pay each holder their tokens' mint price
    /// rounded down, and never more than the rune took in.
    function testFuzz_RefundsNeverExceedTheRaise(uint256 count, uint256 split, uint256 odd) public {
        IRuneLauncher.Terms memory t = _terms();
        t.amountPerMint = 3e18;
        t.mintPrice = 7e6 + 1;
        t.mintCap = 6000;
        uint256 runeId = _etch("ODD", t);
        count = bound(count, 1, 5999);
        _mint(alice, runeId, count);
        RuneToken token = _token(runeId);
        uint256 moved = bound(split, 0, count * t.amountPerMint);
        vm.prank(alice);
        token.transfer(bob, moved);
        uint256 dust = bound(odd, 0, moved);
        vm.prank(bob);
        token.transfer(carol, dust);

        vm.warp(t.mintEnd);
        uint256 paidOut;
        address[3] memory holders = [alice, bob, carol];
        for (uint256 i; i < 3; ++i) {
            uint256 held = token.balanceOf(holders[i]);
            if (held == 0) continue;
            vm.prank(holders[i]);
            uint256 paid = runes.refund(runeId);
            assertEq(paid, Math.mulDiv(held, t.mintPrice, t.amountPerMint));
            paidOut += paid;
        }
        uint256 raised = count * t.mintPrice;
        assertLe(paidOut, raised);
        assertLe(raised - paidOut, 3);
        assertEq(runes.rune(runeId).usdcHeld, raised - paidOut);
        assertEq(_balance(address(runes)), raised - paidOut);
    }

    // ---------------------------------------------------------------- seal

    /// The seal seeds one position at the mint price with the raise less the stake, locked to
    /// the launcher, and reserves the stake.
    function test_SealSeedsAtTheMintPrice() public {
        uint256 runeId = _sealed();
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        RuneSeed.Plan memory plan = runes.seedPlan(_terms(), _usdcIsToken1(r.pool));
        _assertAtMintPrice(runeId);
        IUniswapV3PoolFull p = IUniswapV3PoolFull(r.pool);
        assertEq(p.liquidity(), plan.liquidity);
        (uint128 owned,,,,) =
            p.positions(_positionKey(address(runes), plan.tickLower, plan.tickUpper));
        assertEq(owned, plan.liquidity);
        assertLe(plan.tickLower, plan.tick - 360);
        assertGe(plan.tickUpper, plan.tick + 361);
        assertEq(plan.tickLower % 60, 0);
        assertEq(plan.tickUpper % 60, 0);

        uint256 inPool = _balance(r.pool);
        assertEq(inPool + r.stake, 27_000e6);
        assertLe(inPool, 25_000e6);
        assertGe(inPool, 25_000e6 - 1e6);
        assertEq(r.usdcHeld, r.stake);
        assertEq(_balance(address(runes)), r.stake);
    }

    /// The seal mints the premine, fixes the supply and registers the pool, starting the watch.
    function test_SealFixesSupplyAndRegisters() public {
        uint256 runeId = _sealed();
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        RuneToken token = RuneToken(r.token);
        uint256 premine = 27_000e18 * 500 / 10_000;
        assertEq(token.balanceOf(etcher), premine);
        assertEq(token.balanceOf(address(runes)), 0);
        assertEq(token.totalSupply(), 27_000e18 + premine + token.balanceOf(r.pool));
        assertTrue(token.isSealed());

        IMarketFactory.Registration memory reg = factory.registration(r.pool);
        assertEq(reg.registeredAt, block.timestamp);
        assertEq(reg.token, r.token);
        (,,,, uint16 cardinalityNext,,) = IUniswapV3PoolFull(r.pool).slot0();
        assertEq(cardinalityNext, runes.CARDINALITY_NEXT());
        assertEq(r.sealedAt, block.timestamp);
        (IRuneLauncher.Status s, uint256 opensAt) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Sealed));
        assertEq(opensAt, block.timestamp + 24 hours);
    }

    function test_SealEmits() public {
        uint256 runeId = _etch();
        _mint(alice, runeId, 2700);
        vm.recordLogs();
        runes.seal(runeId);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        RuneToken token = RuneToken(r.token);
        bytes memory data = abi.encode(
            runes.seedPlan(_terms(), _usdcIsToken1(r.pool)).liquidity,
            _balance(r.pool),
            token.balanceOf(r.pool),
            r.stake,
            token.balanceOf(etcher),
            token.totalSupply(),
            block.timestamp + 24 hours
        );
        uint256 found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(runes)) continue;
            ++found;
            assertEq(logs[i].topics[0], IRuneLauncher.Sealed.selector);
            assertEq(uint256(logs[i].topics[1]), runeId);
            assertEq(logs[i].topics[2], bytes32(uint256(uint160(r.pool))));
            assertEq(logs[i].data, data);
        }
        assertEq(found, 1);
    }

    function test_SealOnlyOnceAndOnlyMintedOut() public {
        uint256 runeId = _etch();
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Minting)
        );
        runes.seal(runeId);
        _mint(alice, runeId, 2700);
        runes.seal(runeId);
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Sealed)
        );
        runes.seal(runeId);
    }

    /// After the seal nobody, the launcher included, can mint, burn or rebind the token.
    function test_SealedSupplyIsFixed() public {
        uint256 runeId = _sealed();
        RuneToken token = _token(runeId);
        vm.startPrank(address(runes));
        vm.expectRevert(IRuneToken.AlreadySealed.selector);
        token.mint(alice, 1);
        vm.expectRevert(IRuneToken.AlreadySealed.selector);
        token.burn(alice, 1);
        vm.expectRevert(IRuneToken.AlreadySealed.selector);
        token.bindPool(alice);
        vm.expectRevert(IRuneToken.AlreadySealed.selector);
        token.seal();
        vm.stopPrank();
    }

    function test_OnlyTheLauncherMintsBeforeTheSeal() public {
        uint256 runeId = _etch();
        RuneToken token = _token(runeId);
        vm.startPrank(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.NotLauncher.selector, mallory));
        token.mint(mallory, 1);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.NotLauncher.selector, mallory));
        token.burn(alice, 1);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.NotLauncher.selector, mallory));
        token.bindPool(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.NotLauncher.selector, mallory));
        token.seal();
        vm.stopPrank();
        address pool = token.pool();
        vm.prank(address(runes));
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.PoolAlreadyBound.selector, pool));
        token.bindPool(mallory);
    }

    /// Nobody can register the pool before the seal, so the watch period starts with the seed.
    function test_PoolCannotBeRegisteredBeforeTheSeal() public {
        uint256 runeId = _etch();
        address pool = runes.rune(runeId).pool;
        vm.prank(mallory);
        vm.expectRevert(IRuneToken.NotSealedYet.selector);
        factory.registerPool(pool, 0);
        // Everyone else reads the decimals as usual.
        vm.prank(mallory);
        assertEq(_token(runeId).decimals(), 18);
    }

    /// Before the seal no token reaches the pool but the launcher's seed; after it, anyone's.
    function test_TokenKeptOutOfThePoolUntilTheSeal() public {
        uint256 runeId = _etch();
        _mint(alice, runeId, 2700);
        RuneToken token = _token(runeId);
        address pool = token.pool();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.PoolNotOpenYet.selector, pool));
        token.transfer(pool, 1);
        vm.prank(alice);
        token.approve(mallory, 1);
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneToken.PoolNotOpenYet.selector, pool));
        token.transferFrom(alice, pool, 1);
        runes.seal(runeId);
        vm.prank(alice);
        token.transfer(pool, 1);
    }

    /// Someone moves the empty pool's price as far as it goes, either way, before the seal:
    /// the seal brings it back to the mint price for nothing.
    function test_SealRestoresAMovedEmptyPool() public {
        bool[2] memory up = [true, false];
        for (uint256 i; i < 2; ++i) {
            uint256 runeId = _etch(i == 0 ? "UP" : "DOWN", _terms());
            address pool = runes.rune(runeId).pool;
            PoolMover mover = new PoolMover(IERC20(address(usdc)));
            mover.move(
                pool,
                up[i]
                    ? TickMath.getSqrtPriceAtTick(TickMath.MAX_TICK) - 1
                    : TickMath.getSqrtPriceAtTick(TickMath.MIN_TICK) + 1
            );
            _mint(alice, runeId, 2700);
            runes.seal(runeId);
            _assertAtMintPrice(runeId);
            IRuneLauncher.Rune memory r = runes.rune(runeId);
            assertEq(_balance(r.pool) + r.stake, 27_000e6);
        }
    }

    /// Someone moves the price and puts dollars between it and the mint price: the seal sells
    /// the token into them on the way back, and those dollars join the reserved stake.
    function test_SealRestoresThroughDollarsSomeoneAdded() public {
        uint256 runeId = _etch();
        address pool = runes.rune(runeId).pool;
        bool usdcIsToken1 = _usdcIsToken1(pool);
        RuneSeed.Plan memory plan = runes.seedPlan(_terms(), usdcIsToken1);
        int24 base = plan.tickLower + 360;
        PoolMover mover = new PoolMover(IERC20(address(usdc)));
        deal(address(usdc), address(mover), 100_000e6);
        // Dollars sit where the token is dearer than the mint price, on the dollar side of the
        // moved price.
        if (usdcIsToken1) {
            mover.move(pool, TickMath.getSqrtPriceAtTick(base + 1200));
            mover.addDollars(pool, base + 600, base + 900, 1e17);
        } else {
            mover.move(pool, TickMath.getSqrtPriceAtTick(base - 1200));
            mover.addDollars(pool, base - 900, base - 600, 1e17);
        }
        uint256 added = 100_000e6 - _balance(address(mover));
        assertGt(added, 0);

        _mint(alice, runeId, 2700);
        runes.seal(runeId);
        _assertAtMintPrice(runeId);
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        // The dollars the way back took from the added position are the rune's now.
        assertGt(r.stake, 2000e6 + added / 2);
        assertEq(_balance(address(runes)), r.stake);
        assertEq(_balance(r.pool) + r.stake, 27_000e6 + added);
        vm.warp(block.timestamp + 24 hours);
        runes.openMarket(runeId);
        assertEq(_balance(address(runes)), 0);
    }

    /// Someone creates the token's pool and opens it at another price before the etch: the
    /// etch takes that pool, and the seal brings it to the mint price.
    function test_PoolOpenedByOthersBeforeTheEtch() public {
        address predicted = _predictToken(etcher, "OKEAN\xe2\x80\xa2PERPS", "OKP", 1);
        vm.startPrank(mallory);
        address pool = IUniswapV3FactoryCreate(dex).createPool(predicted, address(usdc), 3000);
        IPoolMove(pool).initialize(TickMath.getSqrtPriceAtTick(1000));
        vm.stopPrank();
        uint256 runeId = _etch();
        assertEq(runes.rune(runeId).pool, pool);
        _mint(alice, runeId, 2700);
        runes.seal(runeId);
        _assertAtMintPrice(runeId);
    }

    // ------------------------------------------------------------ callbacks

    function test_CallbacksOnlyFromTheSealingPool() public {
        uint256 runeId = _sealed();
        address pool = runes.rune(runeId).pool;
        vm.prank(pool);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NotRunePool.selector, pool));
        runes.uniswapV3MintCallback(1, 1, "");
        vm.prank(pool);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NotRunePool.selector, pool));
        runes.uniswapV3SwapCallback(1, 1, "");
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NotRunePool.selector, mallory));
        runes.uniswapV3MintCallback(1, 1, "");
    }

    // --------------------------------------------------------------- market

    function test_OpenMarketWaitsForTheWatchPeriod() public {
        uint256 runeId = _etch();
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Minting)
        );
        runes.openMarket(runeId);
        _mint(alice, runeId, 2700);
        runes.seal(runeId);
        (, uint256 opensAt) = runes.status(runeId);
        vm.warp(opensAt - 1);
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.PoolTooYoung.selector, opensAt));
        runes.openMarket(runeId);
        vm.warp(opensAt);
        address market = runes.openMarket(runeId);

        IRuneLauncher.Rune memory r = runes.rune(runeId);
        assertEq(r.market, market);
        assertEq(factory.marketOf(r.pool), market);
        IMarketFactory.MarketInfo memory info = factory.info(market);
        assertEq(info.creator, r.creator);
        assertEq(uint8(info.tier), uint8(MarketTiers.Tier.Guarded));
        assertEq(PerpMarket(market).creator(), r.creator);
        assertEq(PerpMarket(market).creatorStake(), r.stake);
        RuneMarketCreator creator = RuneMarketCreator(r.creator);
        assertEq(creator.launcher(), address(runes));
        assertEq(creator.etcher(), etcher);
        assertEq(creator.market(), market);
        assertEq(address(creator.usdc()), address(usdc));
        assertEq(_balance(address(runes)), 0);
        assertEq(_balance(r.creator), 0);
        (IRuneLauncher.Status s, uint256 at) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Open));
        assertEq(at, 0);
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Open)
        );
        runes.openMarket(runeId);
    }

    /// The creator does nothing for anyone but the launcher.
    function test_CreatorAnswersOnlyTheLauncher() public {
        (uint256 runeId,) = _open();
        RuneMarketCreator creator = RuneMarketCreator(runes.rune(runeId).creator);
        vm.startPrank(etcher);
        vm.expectRevert(abi.encodeWithSelector(RuneMarketCreator.NotLauncher.selector, etcher));
        creator.forwardFees();
        vm.expectRevert(abi.encodeWithSelector(RuneMarketCreator.NotLauncher.selector, etcher));
        creator.open(factory, address(1), 1);
        vm.stopPrank();
        address market = creator.market();
        vm.prank(address(runes));
        vm.expectRevert(
            abi.encodeWithSelector(RuneMarketCreator.MarketAlreadyOpen.selector, market)
        );
        creator.open(factory, address(1), 1);
    }

    /// Someone else launches a market on the rune's pool first: the rune cannot open its own
    /// while that market is active, and its stake stays reserved here.
    function test_AnotherMarketOnThePoolHoldsTheStake() public {
        uint256 runeId = _sealed();
        vm.warp(block.timestamp + 24 hours);
        address pool = runes.rune(runeId).pool;
        deal(address(usdc), mallory, 2000e6);
        vm.startPrank(mallory);
        usdc.approve(address(factory), 2000e6);
        (address theirs,) = factory.createMarket(pool, MarketTiers.Tier.Guarded, 2000e6);
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(IMarketFactory.MarketExists.selector, pool, theirs));
        runes.openMarket(runeId);
        (IRuneLauncher.Status s,) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Sealed));
        assertEq(_balance(address(runes)), runes.rune(runeId).stake);
    }

    // --------------------------------------------------------- creator fees

    /// Creator fees reach the etcher and nobody else, whether claimed through the launcher or
    /// on the market directly first.
    function test_CreatorFeesReachOnlyTheEtcher() public {
        (uint256 runeId, address market) = _open();
        _trade(market, carol);
        uint256 owed = PerpMarket(market).creatorFeesOwed();
        assertGt(owed, 0);

        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NotEtcher.selector, mallory));
        runes.claimCreatorFees(runeId);

        vm.expectEmit(address(runes));
        emit CreatorFeesForwarded(runeId, etcher, market, owed);
        vm.prank(etcher);
        assertEq(runes.claimCreatorFees(runeId), owed);
        assertEq(_balance(etcher), owed);
        assertEq(PerpMarket(market).creatorFeesOwed(), 0);
        vm.prank(etcher);
        vm.expectRevert(IRuneLauncher.NoCreatorFees.selector);
        runes.claimCreatorFees(runeId);

        // Claimed on the market by someone else: the fees wait in the rune's creator.
        _trade(market, bob);
        uint256 more = PerpMarket(market).creatorFeesOwed();
        assertGt(more, 0);
        vm.prank(mallory);
        PerpMarket(market).claimCreatorFees();
        address creator = runes.rune(runeId).creator;
        assertEq(_balance(creator), more);
        assertEq(_balance(mallory), 0);
        vm.prank(etcher);
        assertEq(runes.claimCreatorFees(runeId), more);
        assertEq(_balance(etcher), owed + more);
        assertEq(_balance(creator), 0);
        assertEq(_balance(address(runes)), 0);
    }

    function test_CreatorFeesOnlyOnceOpen() public {
        uint256 runeId = _sealed();
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(IRuneLauncher.NotEtcher.selector, mallory));
        runes.claimCreatorFees(runeId);
        vm.prank(etcher);
        vm.expectRevert(
            abi.encodeWithSelector(IRuneLauncher.WrongStatus.selector, IRuneLauncher.Status.Sealed)
        );
        runes.claimCreatorFees(runeId);
    }

    // -------------------------------------------------------------- surface

    /// No owner, admin, pause, upgrade, setter, rescue, or way to remove the pool position.
    function test_LauncherSurface() public view {
        string[21] memory allowed = [
            "CARDINALITY_NEXT()",
            "MAX_PREMINE_BPS()",
            "POOL_FEE()",
            "claimCreatorFees(uint256)",
            "dexFactory()",
            "etch(string,string,(uint128,uint128,uint64,uint64,uint64,uint16,uint64))",
            "marketFactory()",
            "mint(uint256,uint256)",
            "mintsOf(uint256,address)",
            "openMarket(uint256)",
            "refund(uint256)",
            "rune(uint256)",
            "runeAt(uint256)",
            "runeCount()",
            "runeIdOf(string)",
            "seal(uint256)",
            "seedPlan((uint128,uint128,uint64,uint64,uint64,uint16,uint64),bool)",
            "status(uint256)",
            "uniswapV3MintCallback(uint256,uint256,bytes)",
            "uniswapV3SwapCallback(int256,int256,bytes)",
            "usdc()"
        ];
        _assertSurface("RuneLauncher", _list(allowed));
    }

    function test_TokenSurface() public view {
        string[17] memory allowed = [
            "allowance(address,address)",
            "approve(address,uint256)",
            "balanceOf(address)",
            "bindPool(address)",
            "burn(address,uint256)",
            "decimals()",
            "isSealed()",
            "launcher()",
            "marketFactory()",
            "mint(address,uint256)",
            "name()",
            "pool()",
            "seal()",
            "symbol()",
            "totalSupply()",
            "transfer(address,uint256)",
            "transferFrom(address,address,uint256)"
        ];
        string[] memory list = new string[](allowed.length);
        for (uint256 i; i < allowed.length; ++i) {
            list[i] = allowed[i];
        }
        _assertSurface("RuneToken", list);
    }

    /// No stake request or withdrawal, no deposit, no wind-down, no other recipient.
    function test_CreatorSurface() public view {
        string[6] memory allowed = [
            "etcher()",
            "forwardFees()",
            "launcher()",
            "market()",
            "open(address,address,uint256)",
            "usdc()"
        ];
        string[] memory list = new string[](allowed.length);
        for (uint256 i; i < allowed.length; ++i) {
            list[i] = allowed[i];
        }
        _assertSurface("RuneMarketCreator", list);
    }

    // -------------------------------------------------------------- helpers

    function _assertAtMintPrice(uint256 runeId) internal view {
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        bool usdcIsToken1 = _usdcIsToken1(r.pool);
        RuneSeed.Plan memory plan = runes.seedPlan(r.terms, usdcIsToken1);
        (uint160 sqrtPrice, int24 tick,,,,,) = IUniswapV3PoolFull(r.pool).slot0();
        assertEq(sqrtPrice, plan.sqrtPriceX96, "open price");
        assertEq(tick, plan.tick, "open tick");
        if (usdcIsToken1) _assertSquare(sqrtPrice, r.terms.mintPrice, r.terms.amountPerMint);
        else _assertSquare(sqrtPrice, r.terms.amountPerMint, r.terms.mintPrice);
    }

    /// The pool's price, squared back, is num / den to within the square root's rounding:
    /// s^2 * den / 2^192 <= num < (s + step)^2 * den / 2^192, where step is 1 below a price of
    /// 2^64 and 2^32 above.
    function _assertSquare(uint256 s, uint256 num, uint256 den) internal pure {
        uint256 step = num / den < 1 << 64 ? 1 : 1 << 32;
        uint256 lhs = Math.mulDiv(Math.mulDiv(s, s, 1 << 96), den, 1 << 96);
        uint256 hi = s + step;
        uint256 rhs = Math.mulDiv(Math.mulDiv(hi, hi, 1 << 96), den, 1 << 96, Math.Rounding.Ceil);
        assertLe(lhs, num, "price above mint price");
        assertGe(rhs, num, "price below mint price");
    }

    function _trade(address market, address who) internal {
        PerpMarket m = PerpMarket(market);
        vm.warp(block.timestamp + 5 minutes);
        PoolTwapAdapter(address(m.adapter())).update();
        deal(address(usdc), who, 500e6);
        vm.startPrank(who);
        usdc.approve(market, 500e6);
        m.depositMargin(500e6);
        m.trade(100e18, type(uint256).max);
        vm.stopPrank();
    }

    function _predictToken(address who, string memory name, string memory symbol, uint256 runeId)
        internal
        view
        returns (address)
    {
        bytes32 salt = keccak256(abi.encode(who, block.number, runeId));
        bytes32 initHash = keccak256(
            abi.encodePacked(type(RuneToken).creationCode, abi.encode(name, symbol, factory))
        );
        return vm.computeCreate2Address(salt, initHash, address(runes));
    }

    function _expectEtchReverts(IRuneLauncher.Terms memory t, bytes memory reason) internal {
        _expectEtchRevertsNamed("TERMS", t, reason);
    }

    function _expectEtchRevertsNamed(
        string memory name,
        IRuneLauncher.Terms memory t,
        bytes memory reason
    ) internal {
        vm.prank(etcher);
        vm.expectRevert(reason);
        runes.etch(name, "OKP", t);
    }

    function _expectMintReverts(uint256 runeId, uint256 count, bytes memory reason) internal {
        deal(address(usdc), alice, 1_000_000e6);
        vm.startPrank(alice);
        usdc.approve(address(runes), type(uint256).max);
        vm.expectRevert(reason);
        runes.mint(runeId, count);
        usdc.approve(address(runes), 0);
        vm.stopPrank();
        deal(address(usdc), alice, 0);
    }

    function _expectRefundReverts(address who, uint256 runeId, bytes memory reason) internal {
        vm.prank(who);
        vm.expectRevert(reason);
        runes.refund(runeId);
    }

    function _list(string[21] memory a) internal pure returns (string[] memory list) {
        list = new string[](a.length);
        for (uint256 i; i < a.length; ++i) {
            list[i] = a[i];
        }
    }

    function _assertSurface(string memory name, string[] memory allowed) internal view {
        string memory path = string.concat(vm.projectRoot(), "/out/", name, ".sol/", name, ".json");
        string[] memory fns = vm.parseJsonKeys(vm.readFile(path), ".methodIdentifiers");
        assertEq(fns.length, allowed.length, string.concat(name, ": function count changed"));
        for (uint256 i; i < fns.length; ++i) {
            bool found;
            for (uint256 j; j < allowed.length && !found; ++j) {
                found = keccak256(bytes(fns[i])) == keccak256(bytes(allowed[j]));
            }
            assertTrue(found, string.concat(name, ": unlisted function ", fns[i]));
        }
    }
}

interface IUniswapV3FactoryCreate {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address);
}
