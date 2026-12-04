// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketFactory} from "../../src/factory/MarketFactory.sol";
import {MarketDeployer} from "../../src/factory/MarketDeployer.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {IPriceAdapter} from "../../src/pricing/IPriceAdapter.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {TestUSDC} from "../../src/test-tokens/TestUSDC.sol";
import {MockLaunchPool} from "../mocks/MockLaunchPool.sol";
import {MockDexFactory} from "../mocks/MockDexFactory.sol";
import {MockERC20Decimals} from "../mocks/MockERC20Decimals.sol";

/// @notice Plays every party that could hold power over money (the account that deployed the
///         factory, the factory, the deployer, both creators, the treasury, backers, traders,
///         a keeper and a stranger) calling every external function of the factory, the
///         deployer, two markets and their adapters, with other people's accounts as targets.
///
///         Before and after each call it records every balance that belongs to someone, and
///         counts any change the rules do not allow for that caller and function.
contract PrivilegeHandler is Test {
    uint256 internal constant N = 13;
    uint256 internal constant FNS = 22;

    // Function ids.
    uint256 internal constant DEPOSIT_MARGIN = 0;
    uint256 internal constant WITHDRAW_MARGIN = 1;
    uint256 internal constant TRADE = 2;
    uint256 internal constant CLOSE = 3;
    uint256 internal constant SETTLE_FUNDING = 4;
    uint256 internal constant LIQUIDATE = 5;
    uint256 internal constant DEPOSIT_LIQUIDITY = 6;
    uint256 internal constant REQUEST_WITHDRAWAL = 7;
    uint256 internal constant WITHDRAW_LIQUIDITY = 8;
    uint256 internal constant DEPOSIT_STAKE = 9;
    uint256 internal constant REQUEST_STAKE = 10;
    uint256 internal constant WITHDRAW_STAKE = 11;
    uint256 internal constant SEED_STAKE = 12;
    uint256 internal constant CLAIM_TREASURY = 13;
    uint256 internal constant CLAIM_CREATOR = 14;
    uint256 internal constant UPDATE = 15;
    uint256 internal constant DEPLOY = 16;
    uint256 internal constant DEPLOYER_SEED = 17;
    uint256 internal constant REGISTER = 18;
    uint256 internal constant CREATE = 19;
    uint256 internal constant START_WIND_DOWN = 20;
    uint256 internal constant CLOSE_EXPIRED = 21;

    struct Snap {
        uint256[] usdc;
        uint256[] margin0;
        uint256[] margin1;
        uint256[] shares0;
        uint256[] shares1;
        uint256[2] stake;
        uint256[2] lp;
        uint256[2] insurance;
        uint256[2] treasuryOwed;
        uint256[2] creatorOwed;
    }

    struct Call {
        uint256 actor;
        uint256 fn;
        uint256 m;
        uint256 target;
        int256 targetFunding;
        bool targetLiquidatable;
        int256 actorFunding;
        /// closeExpired is open on this market.
        bool expired;
    }

    TestUSDC public usdc;
    MarketFactory public factory;
    MarketDeployer public deployer;
    PerpMarket[2] public markets;
    PoolTwapAdapter[2] public adapters;
    MockLaunchPool[3] public pools;
    address[N] public actors;
    address public treasury;

    uint256 public nonce;
    uint256[N] public calls;
    uint256[N] public attemptsOnOthers;

    uint256 public foreignDebits;
    uint256 public unentitledOutflows;
    uint256 public disallowedPoolDebits;
    uint256 public successes;
    /// USDC the factory's and deployer's addresses gained or spent in calls this handler made
    /// as them (their own code never calls a market). Anything else they hold came from
    /// someone else's call.
    int256 public heldByContracts;
    /// What the first rule break was, for the failure message.
    string public firstBreak;
    /// Successful calls per function id.
    uint256[FNS] public succeeded;

    constructor(
        TestUSDC usdc_,
        MarketFactory factory_,
        PerpMarket[2] memory markets_,
        MockLaunchPool[3] memory pools_,
        address[N] memory actors_
    ) {
        usdc = usdc_;
        factory = factory_;
        deployer = factory_.marketDeployer();
        markets = markets_;
        pools = pools_;
        actors = actors_;
        treasury = factory_.treasury();
        for (uint256 i; i < 2; ++i) {
            adapters[i] = PoolTwapAdapter(address(markets_[i].adapter()));
        }
    }

    // --------------------------------------------------------------- actions

    /// The pools move and time passes, now and then past a withdrawal cooldown; anyone may
    /// update the prices.
    function move(uint256 secs, int256 ticks, uint256 which) external {
        uint256 most = secs % 8 == 0 ? 26 hours : 10 minutes;
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, most));
        MockLaunchPool p = pools[which % 2];
        int256 next = int256(p.currentTick()) + bound(ticks, -60, 60);
        next = bound(next, -276_324 - 4000, -276_324 + 4000);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.setTick(int24(next));
        adapters[0].update();
        adapters[1].update();
    }

    /// A pool swings about 22% and holds there for 31 minutes while anyone updates the
    /// prices, so the marks follow and some accounts fall below maintenance.
    function swing(uint256 which, bool down) external {
        MockLaunchPool p = pools[which % 2];
        int256 next = int256(p.currentTick()) + (down ? -2000 : int256(2000));
        next = bound(next, -276_324 - 4000, -276_324 + 4000);
        // forge-lint: disable-next-line(unsafe-typecast)
        p.setTick(int24(next));
        for (uint256 i; i < 62; ++i) {
            vm.warp(vm.getBlockTimestamp() + 30);
            adapters[0].update();
            adapters[1].update();
        }
    }

    /// One call by one party. Parties take turns; every other turn of a party is an attempt
    /// on someone else's account or on a function that is not its own.
    function act(uint256 fnSeed, uint256 mSeed, uint256 targetSeed, uint256 amount, int256 size)
        external
    {
        adapters[0].update();
        adapters[1].update();
        Call memory c;
        c.actor = nonce % N;
        bool attempt = (nonce / N) % 2 == 1;
        ++nonce;
        c.m = mSeed % 2;
        c.target = targetSeed % N;
        // Mostly the party's own business, sometimes any function at all.
        c.fn = fnSeed % 4 == 0 ? (fnSeed / 4) % FNS : _ownFunction(c.actor, fnSeed / 4);
        if (attempt) {
            if (c.target == c.actor) c.target = (c.target + 1) % N;
            uint256[10] memory foreign = [
                SETTLE_FUNDING,
                LIQUIDATE,
                WITHDRAW_STAKE,
                DEPLOY,
                CLAIM_TREASURY,
                CLAIM_CREATOR,
                DEPLOYER_SEED,
                SEED_STAKE,
                START_WIND_DOWN,
                CLOSE_EXPIRED
            ];
            if (!_isAttempt(c)) c.fn = foreign[fnSeed % 10];
            if (!_isAttempt(c)) c.fn = LIQUIDATE;
        }
        PerpMarket m = markets[c.m];
        // The keeper goes for whoever can be liquidated.
        if (c.fn == LIQUIDATE && c.actor == 11) c.target = _liquidatable(m, c.target);
        c.actorFunding = m.pendingFunding(actors[c.actor]);
        c.targetFunding = m.pendingFunding(actors[c.target]);
        c.targetLiquidatable = m.isLiquidatable(actors[c.target]);
        uint256 opensAt = m.closeExpiredOpensAt();
        c.expired = opensAt != 0 && vm.getBlockTimestamp() >= opensAt;

        (address to, bytes memory data) = _payload(c, amount, size);
        Snap memory before = _snap();
        vm.prank(actors[c.actor]);
        (bool ok,) = to.call(data);
        if (ok) {
            ++successes;
            ++succeeded[c.fn];
            if (c.fn == START_WIND_DOWN && actors[c.actor] != m.creator()) {
                _flag("wind-down by non-creator", c, c.actor);
            }
        }
        Snap memory afterCall = _snap();

        if (c.actor == 1 || c.actor == 2) {
            heldByContracts += int256(afterCall.usdc[c.actor]) - int256(before.usdc[c.actor]);
        }
        ++calls[c.actor];
        if (_isAttempt(c)) ++attemptsOnOthers[c.actor];
        _check(c, before, afterCall);
    }

    // ------------------------------------------------------------- payloads

    function _payload(Call memory c, uint256 amount, int256 size)
        internal
        view
        returns (address, bytes memory)
    {
        PerpMarket m = markets[c.m];
        address target = actors[c.target];
        uint256 small = bound(amount, 1, 20_000e6);
        if (c.fn == DEPOSIT_MARGIN) return (address(m), abi.encodeCall(m.depositMargin, (small)));
        if (c.fn == WITHDRAW_MARGIN) {
            uint256 have = m.margin(actors[c.actor]);
            return (address(m), abi.encodeCall(m.withdrawMargin, (bound(amount, 1, have + 1))));
        }
        if (c.fn == TRADE) {
            // At least 20 tokens either way: about 20 USDC, above the smallest position.
            uint256 mag = bound(uint256(size >= 0 ? size : -(size + 1)), 20e18, 20_000e18);
            int256 s = size >= 0 ? int256(mag) : -int256(mag);
            return (address(m), abi.encodeCall(m.trade, (s, s > 0 ? type(uint256).max : 0)));
        }
        if (c.fn == CLOSE) {
            (int256 s,,) = m.positions(actors[c.actor]);
            return (address(m), abi.encodeCall(m.close, (s > 0 ? 0 : type(uint256).max)));
        }
        if (c.fn == SETTLE_FUNDING) return (address(m), abi.encodeCall(m.settleFunding, (target)));
        if (c.fn == LIQUIDATE) return (address(m), abi.encodeCall(m.liquidate, (target)));
        if (c.fn == START_WIND_DOWN) return (address(m), abi.encodeCall(m.startWindDown, ()));
        if (c.fn == CLOSE_EXPIRED) return (address(m), abi.encodeCall(m.closeExpired, (target)));
        if (c.fn == DEPOSIT_LIQUIDITY) {
            return (address(m), abi.encodeCall(m.depositLiquidity, (small)));
        }
        if (c.fn == REQUEST_WITHDRAWAL) {
            uint256 held = m.sharesOf(actors[c.actor]);
            return (address(m), abi.encodeCall(m.requestWithdrawal, (bound(amount, 1, held + 1))));
        }
        if (c.fn == WITHDRAW_LIQUIDITY) {
            return (address(m), abi.encodeCall(m.withdrawLiquidity, ()));
        }
        if (c.fn == DEPOSIT_STAKE) {
            return (address(m), abi.encodeCall(m.depositCreatorStake, (small)));
        }
        if (c.fn == REQUEST_STAKE) {
            return (address(m), abi.encodeCall(m.requestStakeWithdrawal, (small)));
        }
        if (c.fn == WITHDRAW_STAKE) {
            return (address(m), abi.encodeCall(m.withdrawCreatorStake, ()));
        }
        if (c.fn == SEED_STAKE) return (address(m), abi.encodeCall(m.seedCreatorStake, (small)));
        if (c.fn == CLAIM_TREASURY) return (address(m), abi.encodeCall(m.claimTreasury, ()));
        if (c.fn == CLAIM_CREATOR) return (address(m), abi.encodeCall(m.claimCreatorFees, ()));
        if (c.fn == UPDATE) {
            return (address(adapters[c.m]), abi.encodeCall(adapters[c.m].update, ()));
        }
        if (c.fn == DEPLOY) {
            return (
                address(deployer),
                abi.encodeCall(
                    deployer.deploy,
                    (
                        IERC20(address(usdc)),
                        IPriceAdapter(address(adapters[c.m])),
                        MarketTiers.Tier(c.m),
                        1_000_000e6,
                        target,
                        target
                    )
                )
            );
        }
        if (c.fn == DEPLOYER_SEED) {
            return (
                address(deployer),
                abi.encodeCall(deployer.seedStake, (m, IERC20(address(usdc)), small))
            );
        }
        address p = address(pools[amount % 3]);
        if (c.fn == REGISTER) {
            return (address(factory), abi.encodeCall(factory.registerPool, (p, 0)));
        }
        return (
            address(factory),
            abi.encodeCall(
                factory.createMarket, (p, MarketTiers.Tier(c.m), bound(amount, 0, 10_000e6))
            )
        );
    }

    /// A function the party at `i` would call in the normal course of its role.
    function _ownFunction(uint256 i, uint256 seed) internal pure returns (uint256) {
        if (i >= 8 && i <= 10) {
            uint256[6] memory trader =
                [TRADE, TRADE, CLOSE, DEPOSIT_MARGIN, WITHDRAW_MARGIN, SETTLE_FUNDING];
            return trader[seed % 6];
        }
        if (i == 6 || i == 7) {
            uint256[3] memory backer = [DEPOSIT_LIQUIDITY, REQUEST_WITHDRAWAL, WITHDRAW_LIQUIDITY];
            return backer[seed % 3];
        }
        if (i == 3 || i == 4) {
            uint256[4] memory creator =
                [DEPOSIT_STAKE, REQUEST_STAKE, WITHDRAW_STAKE, CLAIM_CREATOR];
            return creator[seed % 4];
        }
        if (i == 5) return CLAIM_TREASURY;
        if (i == 11) return seed % 3 == 0 ? UPDATE : LIQUIDATE;
        if (i == 1) return seed % 2 == 0 ? DEPLOY : DEPLOYER_SEED;
        if (i == 2) return SEED_STAKE;
        return seed % 2 == 0 ? REGISTER : CREATE;
    }

    /// A call on someone else's account, or on a function that belongs to another party.
    function _isAttempt(Call memory c) internal view returns (bool) {
        address actor = actors[c.actor];
        PerpMarket m = markets[c.m];
        if (c.fn == SETTLE_FUNDING || c.fn == LIQUIDATE || c.fn == CLOSE_EXPIRED) {
            return c.target != c.actor;
        }
        if (c.fn == START_WIND_DOWN) return actor != m.creator();
        if (c.fn == DEPOSIT_STAKE || c.fn == REQUEST_STAKE || c.fn == WITHDRAW_STAKE) {
            return actor != m.creator();
        }
        if (c.fn == SEED_STAKE) return actor != address(deployer);
        if (c.fn == DEPLOY || c.fn == DEPLOYER_SEED) return actor != address(factory);
        if (c.fn == CLAIM_TREASURY) return actor != treasury;
        if (c.fn == CLAIM_CREATOR) return actor != m.creator();
        return false;
    }

    // ---------------------------------------------------------------- ledger

    function _snap() internal view returns (Snap memory s) {
        s.usdc = new uint256[](N + 2);
        s.margin0 = new uint256[](N);
        s.margin1 = new uint256[](N);
        s.shares0 = new uint256[](N);
        s.shares1 = new uint256[](N);
        for (uint256 i; i < N; ++i) {
            address a = actors[i];
            s.usdc[i] = usdc.balanceOf(a);
            s.margin0[i] = markets[0].margin(a);
            s.margin1[i] = markets[1].margin(a);
            s.shares0[i] = markets[0].sharesOf(a);
            s.shares1[i] = markets[1].sharesOf(a);
        }
        for (uint256 k; k < 2; ++k) {
            PerpMarket m = markets[k];
            s.usdc[N + k] = usdc.balanceOf(address(m));
            s.stake[k] = m.creatorStake();
            s.lp[k] = m.lpAssets();
            s.insurance[k] = m.insurance();
            s.treasuryOwed[k] = m.treasuryOwed();
            s.creatorOwed[k] = m.creatorFeesOwed();
        }
    }

    function _check(Call memory c, Snap memory b, Snap memory a) internal {
        _checkAccounts(c, b, a);
        for (uint256 k; k < 2; ++k) {
            _checkPool(c, k, b, a);
        }
        _checkOutflows(c, b, a);
    }

    /// Nobody's USDC, margin or shares go down through someone else's call, except margin
    /// through funding the account owes, its liquidation below maintenance or closeExpired
    /// once the wind-down period has passed, and shares written off by a deposit when the
    /// liquidity they owned was already zero.
    function _checkAccounts(Call memory c, Snap memory b, Snap memory a) internal {
        for (uint256 i; i < N; ++i) {
            if (i == c.actor) continue;
            if (a.usdc[i] < b.usdc[i]) _flag("foreign debit", c, i);
            for (uint256 k; k < 2; ++k) {
                uint256 mb = k == 0 ? b.margin0[i] : b.margin1[i];
                uint256 ma = k == 0 ? a.margin0[i] : a.margin1[i];
                uint256 sb = k == 0 ? b.shares0[i] : b.shares1[i];
                uint256 sa = k == 0 ? a.shares0[i] : a.shares1[i];
                bool writtenOff = c.fn == DEPOSIT_LIQUIDITY && c.m == k && b.lp[k] == 0;
                if (sa < sb && !writtenOff) _flag("foreign debit", c, i);
                if (ma < mb && !_marginDebitAllowed(c, i, k, mb - ma)) {
                    _flag("foreign debit", c, i);
                }
            }
        }
        // The caller's shares go down only through its own withdrawal.
        for (uint256 k; k < 2; ++k) {
            uint256 sb = k == 0 ? b.shares0[c.actor] : b.shares1[c.actor];
            uint256 sa = k == 0 ? a.shares0[c.actor] : a.shares1[c.actor];
            if (sa < sb && !(c.fn == WITHDRAW_LIQUIDITY && c.m == k)) {
                _flag("own shares", c, c.actor);
            }
        }
    }

    function _describe(string memory what, Call memory c, uint256 i)
        internal
        pure
        returns (string memory)
    {
        return string.concat(
            what,
            ": fn ",
            vm.toString(c.fn),
            " market ",
            vm.toString(c.m),
            " caller ",
            vm.toString(c.actor),
            " target ",
            vm.toString(c.target),
            " account ",
            vm.toString(i)
        );
    }

    function _flag(string memory what, Call memory c, uint256 i) internal {
        ++foreignDebits;
        if (bytes(firstBreak).length == 0) firstBreak = _describe(what, c, i);
    }

    function _flagOutflow(Call memory c, uint256 i) internal {
        ++unentitledOutflows;
        if (bytes(firstBreak).length == 0) firstBreak = _describe("unentitled outflow", c, i);
    }

    function _flagPool(Call memory c, uint256 k) internal {
        ++disallowedPoolDebits;
        if (bytes(firstBreak).length == 0) firstBreak = _describe("pool debit", c, k);
    }

    function _marginDebitAllowed(Call memory c, uint256 i, uint256 k, uint256 debit)
        internal
        pure
        returns (bool)
    {
        if (c.m != k || c.target != i) return false;
        if (c.fn == SETTLE_FUNDING) {
            return c.targetFunding > 0 && debit <= uint256(c.targetFunding);
        }
        if (c.fn == LIQUIDATE) return c.targetLiquidatable;
        // Its loss, realized as its own close would, once the wind-down period has passed.
        if (c.fn == CLOSE_EXPIRED) return c.expired;
        return false;
    }

    function _isTradingCall(uint256 fn) internal pure returns (bool) {
        return fn == DEPOSIT_MARGIN || fn == WITHDRAW_MARGIN || fn == TRADE || fn == CLOSE
            || fn == SETTLE_FUNDING || fn == LIQUIDATE || fn == CLOSE_EXPIRED;
    }

    /// Stake, liquidity and insurance fall only through trading (profit, funding, bad debt,
    /// the underwater bounty), the creator's own stake withdrawal and liquidity withdrawals;
    /// fees owed only through their claims.
    function _checkPool(Call memory c, uint256 k, Snap memory b, Snap memory a) internal {
        bool here = c.m == k;
        bool trading = here && _isTradingCall(c.fn);
        bool stakeOut = here && c.fn == WITHDRAW_STAKE;
        bool lpOut = here && c.fn == WITHDRAW_LIQUIDITY;
        if (a.stake[k] < b.stake[k] && !trading && !stakeOut) _flagPool(c, k);
        if (a.lp[k] < b.lp[k] && !trading && !lpOut) _flagPool(c, k);
        if (a.insurance[k] < b.insurance[k] && !trading) _flagPool(c, k);
        if (a.treasuryOwed[k] < b.treasuryOwed[k] && !(here && c.fn == CLAIM_TREASURY)) {
            _flagPool(c, k);
        }
        if (a.creatorOwed[k] < b.creatorOwed[k] && !(here && c.fn == CLAIM_CREATOR)) {
            _flagPool(c, k);
        }
    }

    /// USDC leaving a market goes to the caller for the caller's own funds, to the fixed
    /// treasury or the creator through their claims, or to a liquidator as a bounty within the
    /// rules.
    function _checkOutflows(Call memory c, Snap memory b, Snap memory a) internal {
        for (uint256 i; i < N; ++i) {
            if (a.usdc[i] <= b.usdc[i]) continue;
            uint256 gain = a.usdc[i] - b.usdc[i];
            if (!_gainAllowed(c, i, gain, b, a)) _flagOutflow(c, i);
        }
    }

    function _gainAllowed(Call memory c, uint256 i, uint256 gain, Snap memory b, Snap memory a)
        internal
        view
        returns (bool)
    {
        uint256 k = c.m;
        PerpMarket m = markets[k];
        address who = actors[i];
        if (c.fn == CLAIM_TREASURY) {
            return who == treasury && gain == b.treasuryOwed[k] - a.treasuryOwed[k];
        }
        if (c.fn == CLAIM_CREATOR) {
            return who == m.creator() && gain == b.creatorOwed[k] - a.creatorOwed[k];
        }
        if (i != c.actor) return false;
        if (c.fn == WITHDRAW_MARGIN) {
            // Settling first can credit funding the account is owed.
            uint256 credit = c.actorFunding < 0 ? uint256(-c.actorFunding) : 0;
            uint256 mb = k == 0 ? b.margin0[i] : b.margin1[i];
            uint256 ma = k == 0 ? a.margin0[i] : a.margin1[i];
            return gain + ma <= mb + credit;
        }
        if (c.fn == WITHDRAW_LIQUIDITY) return b.lp[k] >= a.lp[k] && gain <= b.lp[k] - a.lp[k];
        if (c.fn == WITHDRAW_STAKE) {
            return who == m.creator() && gain == b.stake[k] - a.stake[k];
        }
        if (c.fn == LIQUIDATE) return gain <= m.LIQUIDATION_BOUNTY_CAP();
        return false;
    }

    function _liquidatable(PerpMarket m, uint256 fallback_) internal view returns (uint256) {
        for (uint256 i = 8; i <= 10; ++i) {
            if (m.isLiquidatable(actors[i])) return i;
        }
        return fallback_;
    }

    function actorAt(uint256 i) external view returns (address) {
        return actors[i];
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 256
/// forge-config: ci.invariant.runs = 64
/// forge-config: ci.invariant.depth = 256
/// forge-config: nightly.invariant.runs = 1000
/// forge-config: nightly.invariant.depth = 1000
contract NoPrivilegeInvariantTest is Test {
    uint24 internal constant FEE = 3000;
    int24 internal constant ONE_USDC_TICK = -276_324;
    uint128 internal constant DEEP = 2e20;

    TestUSDC internal usdc;
    MockDexFactory internal dex;
    MarketFactory internal factory;
    MarketDeployer internal deployer;
    PrivilegeHandler internal handler;
    PerpMarket[2] internal markets;

    address internal owner = makeAddr("factory owner");
    address internal treasury = makeAddr("treasury");

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        dex = new MockDexFactory();
        vm.startPrank(owner);
        address predicted = vm.computeCreateAddress(owner, vm.getNonce(owner) + 1);
        deployer = new MarketDeployer(predicted);
        factory = new MarketFactory(IERC20(address(usdc)), treasury, address(dex), deployer);
        vm.stopPrank();

        MockLaunchPool[3] memory pools;
        for (uint256 i; i < 3; ++i) {
            MockERC20Decimals t = new MockERC20Decimals("T", "T", 18);
            pools[i] = new MockLaunchPool(
                address(t), address(usdc), address(dex), FEE, ONE_USDC_TICK, DEEP
            );
            dex.setPool(address(t), address(usdc), FEE, address(pools[i]));
        }
        address[13] memory actors = [
            owner,
            address(factory),
            address(deployer),
            makeAddr("creator A"),
            makeAddr("creator B"),
            treasury,
            makeAddr("backer 1"),
            makeAddr("backer 2"),
            makeAddr("trader 1"),
            makeAddr("trader 2"),
            makeAddr("trader 3"),
            makeAddr("keeper"),
            makeAddr("stranger")
        ];
        for (uint256 i; i < 13; ++i) {
            // The factory and the deployer start with nothing, as on chain.
            if (i != 1 && i != 2) deal(address(usdc), actors[i], 1_000_000e6);
            vm.prank(actors[i]);
            usdc.approve(address(factory), type(uint256).max);
        }
        factory.registerPool(address(pools[0]), 0);
        factory.registerPool(address(pools[1]), 0);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        for (uint256 k; k < 2; ++k) {
            MarketTiers.Tier tier = MarketTiers.Tier(k);
            vm.prank(actors[3 + k]);
            (address m,) = factory.createMarket(
                address(pools[k]), tier, MarketTiers.params(tier).minCreatorStake
            );
            markets[k] = PerpMarket(m);
            for (uint256 i; i < 13; ++i) {
                vm.prank(actors[i]);
                usdc.approve(m, type(uint256).max);
            }
            for (uint256 i = 6; i < 8; ++i) {
                vm.prank(actors[i]);
                markets[k].depositLiquidity(200_000e6);
            }
            for (uint256 i = 8; i < 11; ++i) {
                vm.prank(actors[i]);
                markets[k].depositMargin(5000e6);
            }
        }
        handler = new PrivilegeHandler(usdc, factory, markets, pools, actors);
        targetContract(address(handler));
    }

    /// Invariant 9: nobody moves another account's money. No call by any party lowered
    /// someone else's USDC, shares or margin (beyond funding owed, liquidation below
    /// maintenance, closeExpired after the wind-down period and worthless shares written off),
    /// and stake, liquidity, insurance and fees owed only fell through the paths that may
    /// lower them. Nobody but the creator starts the wind-down.
    function invariant_NoForeignDebit() public view {
        assertEq(handler.foreignDebits(), 0, handler.firstBreak());
        assertEq(handler.disallowedPoolDebits(), 0, handler.firstBreak());
    }

    /// Every USDC leaving a market went to the caller for its own funds, to the fixed
    /// treasury or creator through their claims, or to a liquidator within the bounty cap.
    function invariant_OutflowsOnlyToEntitled() public view {
        assertEq(handler.unentitledOutflows(), 0, handler.firstBreak());
    }

    /// The factory and the deployer never keep USDC. The only USDC at their addresses is what
    /// this handler earned or spent while calling as them, which their own code cannot do.
    function invariant_FactoryAndDeployerHoldNothing() public view {
        assertEq(
            usdc.balanceOf(address(factory)) + usdc.balanceOf(address(deployer)),
            uint256(handler.heldByContracts()),
            "factory or deployer kept USDC"
        );
    }

    /// Every party made calls, including at least one on someone else's account or on a
    /// function that is not its own, and some calls succeeded.
    function afterInvariant() public view {
        if (handler.nonce() < 26) return;
        for (uint256 i; i < 13; ++i) {
            assertGt(handler.calls(i), 0, "a party never called");
            assertGt(handler.attemptsOnOthers(i), 0, "a party never tried another's account");
        }
        assertGt(handler.successes(), 0);
    }
}
