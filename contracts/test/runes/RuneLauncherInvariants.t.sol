// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {IRuneLauncher} from "../../src/runes/IRuneLauncher.sol";
import {RuneLauncher} from "../../src/runes/RuneLauncher.sol";
import {RuneToken} from "../../src/runes/RuneToken.sol";
import {RuneBase} from "./RuneBase.sol";

/// @notice Drives three runes through random mints, transfers, refunds, seals, market openings
///         and time, keeping its own record of every dollar in and out.
contract RuneHandler is Test {
    RuneLauncher internal immutable RUNES;
    IERC20 internal immutable USDC;
    address[4] internal actors;

    uint256 public constant RUNES_COUNT = 3;
    mapping(uint256 runeId => uint256) public paidIn;
    mapping(uint256 runeId => uint256) public refunded;
    mapping(uint256 runeId => uint256) public burned;
    uint256 public calls;
    uint256 public seals;
    uint256 public opens;
    uint256 public refunds;

    constructor(RuneLauncher runes_) {
        RUNES = runes_;
        USDC = runes_.usdc();
        for (uint256 i; i < actors.length; ++i) {
            actors[i] = makeAddr(string.concat("actor", vm.toString(i)));
        }
    }

    function mint(uint256 runeSeed, uint256 actorSeed, uint256 count) external {
        ++calls;
        uint256 runeId = _runeId(runeSeed);
        IRuneLauncher.Rune memory r = RUNES.rune(runeId);
        (IRuneLauncher.Status s,) = RUNES.status(runeId);
        if (s != IRuneLauncher.Status.Minting || block.timestamp < r.terms.mintStart) return;
        address who = actors[actorSeed % actors.length];
        uint256 left = r.terms.mintCap - r.minted;
        if (r.terms.maxMintsPerWallet != 0) {
            left = Math.min(left, r.terms.maxMintsPerWallet - RUNES.mintsOf(runeId, who));
        }
        if (left == 0) return;
        count = bound(count, 1, left);
        uint256 cost = count * r.terms.mintPrice;
        deal(address(USDC), who, cost);
        vm.startPrank(who);
        USDC.approve(address(RUNES), cost);
        RUNES.mint(runeId, count);
        vm.stopPrank();
        paidIn[runeId] += cost;
    }

    function transfer(uint256 runeSeed, uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        ++calls;
        RuneToken token = RuneToken(RUNES.rune(_runeId(runeSeed)).token);
        address from = actors[fromSeed % actors.length];
        address to = actors[toSeed % actors.length];
        amount = bound(amount, 0, token.balanceOf(from));
        vm.prank(from);
        token.transfer(to, amount);
    }

    function refund(uint256 runeSeed, uint256 actorSeed) external {
        ++calls;
        uint256 runeId = _runeId(runeSeed);
        (IRuneLauncher.Status s,) = RUNES.status(runeId);
        address who = actors[actorSeed % actors.length];
        RuneToken token = RuneToken(RUNES.rune(runeId).token);
        uint256 tokens = token.balanceOf(who);
        if (s != IRuneLauncher.Status.Failed || tokens == 0) return;
        vm.prank(who);
        refunded[runeId] += RUNES.refund(runeId);
        burned[runeId] += tokens;
        ++refunds;
    }

    function seal(uint256 runeSeed) external {
        ++calls;
        uint256 runeId = _runeId(runeSeed);
        (IRuneLauncher.Status s,) = RUNES.status(runeId);
        if (s != IRuneLauncher.Status.MintedOut) return;
        RUNES.seal(runeId);
        ++seals;
    }

    function openMarket(uint256 runeSeed) external {
        ++calls;
        uint256 runeId = _runeId(runeSeed);
        (IRuneLauncher.Status s, uint256 opensAt) = RUNES.status(runeId);
        if (s != IRuneLauncher.Status.Sealed || block.timestamp < opensAt) return;
        RUNES.openMarket(runeId);
        ++opens;
    }

    function claimFees(uint256 runeSeed) external {
        ++calls;
        uint256 runeId = _runeId(runeSeed);
        IRuneLauncher.Rune memory r = RUNES.rune(runeId);
        if (r.market == address(0) || PerpMarket(r.market).creatorFeesOwed() == 0) return;
        vm.prank(r.etcher);
        RUNES.claimCreatorFees(runeId);
    }

    function warp(uint256 secondsAhead) external {
        ++calls;
        vm.warp(block.timestamp + bound(secondsAhead, 1 minutes, 6 hours));
    }

    function actorAt(uint256 i) external view returns (address) {
        return actors[i];
    }

    function _runeId(uint256 seed) internal pure returns (uint256) {
        return seed % RUNES_COUNT + 1;
    }
}

/// @notice The rune launcher's accounting under random use: every dollar it holds belongs to a
///         rune, each rune holds exactly what its status says, refunds are always covered, and
///         the launcher never holds a rune token.
contract RuneLauncherInvariantsTest is RuneBase {
    RuneHandler internal handler;

    function setUp() public override {
        super.setUp();
        IRuneLauncher.Terms memory t = _terms();
        // Small raises, so mints, refunds, seals and openings all happen within a run.
        t.mintCap = 2200;
        _etch("ALPHA", t);
        t.maxMintsPerWallet = 600;
        _etch("BETA", t);
        t.maxMintsPerWallet = 0;
        t.mintEnd = uint64(block.timestamp + 6 hours);
        t.premineBps = 0;
        _etch("GAMMA", t);
        handler = new RuneHandler(runes);
        targetContract(address(handler));
    }

    /// The launcher's dollars are exactly the sum of what it holds for each rune.
    function invariant_EveryDollarBelongsToARune() public view {
        assertEq(_balance(address(runes)), _heldTotal());
    }

    /// Each rune holds what its status says: the raise while minting, the raise less refunds
    /// once failed, the reserved stake once sealed, nothing once open.
    function invariant_EachRuneHoldsWhatItsStatusSays() public view {
        uint256 minStake = MarketTiers.params(MarketTiers.Tier.Guarded).minCreatorStake;
        for (uint256 id = 1; id <= 3; ++id) {
            IRuneLauncher.Rune memory r = runes.rune(id);
            (IRuneLauncher.Status s,) = runes.status(id);
            uint256 inFlow = handler.paidIn(id);
            assertEq(inFlow, uint256(r.minted) * r.terms.mintPrice);
            if (s == IRuneLauncher.Status.Minting || s == IRuneLauncher.Status.MintedOut) {
                assertEq(r.usdcHeld, inFlow);
            } else if (s == IRuneLauncher.Status.Failed) {
                assertEq(r.usdcHeld, inFlow - handler.refunded(id));
            } else if (s == IRuneLauncher.Status.Sealed) {
                assertEq(r.usdcHeld, r.stake);
                assertGe(r.stake, minStake);
            } else {
                assertEq(r.usdcHeld, 0);
                assertEq(PerpMarket(r.market).creatorStake(), r.stake);
                assertEq(_balance(r.creator), 0);
            }
        }
    }

    /// Before the seal, every token in existence is backed by its mint price in the launcher:
    /// all holders refunding at once would be paid in full.
    function invariant_RefundsAlwaysCovered() public view {
        for (uint256 id = 1; id <= 3; ++id) {
            IRuneLauncher.Rune memory r = runes.rune(id);
            RuneToken token = RuneToken(r.token);
            if (token.isSealed()) continue;
            assertEq(
                token.totalSupply(), uint256(r.minted) * r.terms.amountPerMint - handler.burned(id)
            );
            assertGe(
                r.usdcHeld,
                Math.mulDiv(token.totalSupply(), r.terms.mintPrice, r.terms.amountPerMint)
            );
            assertLe(handler.refunded(id), handler.paidIn(id));
        }
    }

    /// The launcher never keeps a rune token: paid mints go to the minter, the seed to the
    /// pool and the premine to the etcher.
    function invariant_LauncherHoldsNoRuneTokens() public view {
        for (uint256 id = 1; id <= 3; ++id) {
            assertEq(_token(id).balanceOf(address(runes)), 0);
        }
    }

    /// Names keep their runes.
    function invariant_NamesKeepTheirRunes() public view {
        assertEq(runes.runeIdOf("ALPHA"), 1);
        assertEq(runes.runeIdOf("BETA"), 2);
        assertEq(runes.runeIdOf("GAMMA"), 3);
        assertEq(runes.runeCount(), 3);
    }
}
